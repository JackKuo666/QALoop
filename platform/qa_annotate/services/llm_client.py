"""OpenAI 兼容 Chat Completions 客户端（自适应不同模型的请求参数差异）

不同模型 / 网关对请求参数的要求并不相同，例如：

- 较新的推理模型要求使用 ``max_completion_tokens``，旧模型 / 部分兼容网关只认 ``max_tokens``；
- 推理模型在开启推理（默认）时会拒绝 ``temperature`` / ``top_p`` 等采样参数；
- 个别模型不支持某些 ``reasoning_effort`` 取值。

本模块的策略是：默认只发送各模型都接受的最小参数集合（model、messages、输出上限），
可选的额外参数通过配置传入；若服务端返回 400/422 并指明某个参数不被支持，则自动
调整后重试（互换 token 上限参数名，或丢弃该可选参数），并记住该 (base_url, model)
的调整结果，避免每次请求都多一次失败往返。这样切换模型时通常只需修改
``LLM_MODEL_NAME``，不需要改代码。
"""

import json
import logging
import re
from typing import Any

import httpx

logger = logging.getLogger(__name__)

TOKEN_PARAMS = ("max_completion_tokens", "max_tokens")
PROTECTED_PARAMS = ("model", "messages")
MAX_ADAPTATIONS = 3

# (base_url, model_name) -> {"token_param": str, "drop": set[str]}
_LEARNED: dict[tuple[str, str], dict[str, Any]] = {}

_UNSUPPORTED_PATTERNS = (
    r"[Uu]nsupported (?:parameter|value)s?[:\s]+['\"`]?([A-Za-z_][\w.]*)",
    r"['\"`]([A-Za-z_][\w.]*)['\"`] is not supported",
    r"[Pp]arameter ['\"`]?([A-Za-z_][\w.]*)['\"`]? is not supported",
    r"[Uu]nrecognized request argument[^:]*:\s*['\"`]?([A-Za-z_][\w.]*)",
)


def parse_extra_params(raw: str | None) -> dict[str, Any]:
    """解析额外请求参数（JSON 对象字符串）。

    例如 ``{"reasoning_effort": "low"}``。非法 JSON 或非对象时忽略并记录警告；
    ``model`` / ``messages`` 不允许被覆盖。
    """
    text = (raw or "").strip()
    if not text:
        return {}
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        logger.warning("LLM_EXTRA_PARAMS 不是合法 JSON，已忽略：%s", exc)
        return {}
    if not isinstance(data, dict):
        logger.warning("LLM_EXTRA_PARAMS 必须是 JSON 对象，已忽略")
        return {}
    return {k: v for k, v in data.items() if k not in PROTECTED_PARAMS}


def find_unsupported_param(body_text: str, payload: dict[str, Any]) -> str | None:
    """从错误响应中找出被服务端拒绝的请求参数名（必须存在于当前 payload 中）。"""
    message = body_text or ""
    try:
        data = json.loads(body_text)
        error = data.get("error") if isinstance(data, dict) else None
        if isinstance(error, dict):
            param = error.get("param")
            if isinstance(param, str) and param in payload:
                return param
            if isinstance(error.get("message"), str):
                message = error["message"]
        elif isinstance(data, dict) and isinstance(data.get("message"), str):
            message = data["message"]
    except (json.JSONDecodeError, AttributeError):
        pass

    for pattern in _UNSUPPORTED_PATTERNS:
        match = re.search(pattern, message)
        if match and match.group(1) in payload:
            return match.group(1)
    return None


def _apply_adaptation(payload: dict[str, Any], param: str, swapped: set[str]) -> bool:
    """按被拒绝的参数调整 payload；无法调整时返回 False。"""
    if param in PROTECTED_PARAMS:
        return False
    if param in TOKEN_PARAMS:
        value = payload.pop(param)
        other = "max_tokens" if param == "max_completion_tokens" else "max_completion_tokens"
        if other not in swapped and other not in payload:
            swapped.add(param)
            payload[other] = value
        return True
    payload.pop(param, None)
    return True


def _build_payload(
    model_name: str,
    system_prompt: str,
    user_message: str,
    max_output_tokens: int,
    extra_params: dict[str, Any] | None,
    learned: dict[str, Any] | None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "model": model_name,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message},
        ],
    }
    extras = dict(extra_params or {})
    if learned and "token_param" in learned:
        for name in TOKEN_PARAMS:
            if name in extras and learned["token_param"] != name:
                value = extras.pop(name)
                if learned["token_param"]:
                    extras[learned["token_param"]] = value
    if not any(k in extras for k in TOKEN_PARAMS):
        token_param: str | None = "max_completion_tokens"
        if learned and "token_param" in learned:
            token_param = learned["token_param"]  # 可能为 None：该模型不接受任何上限参数
        if token_param:
            payload[token_param] = max_output_tokens
    payload.update(extras)
    for dropped in (learned or {}).get("drop", set()):
        payload.pop(dropped, None)
    return payload


async def chat_completion(
    *,
    api_key: str,
    base_url: str,
    model_name: str,
    system_prompt: str,
    user_message: str,
    max_output_tokens: int = 4096,
    extra_params: dict[str, Any] | None = None,
    timeout: float = 180.0,
    client: httpx.AsyncClient | None = None,
) -> str:
    """调用 OpenAI 兼容的 Chat Completions API，并按服务端反馈自适应请求参数。

    Raises:
        RuntimeError: 请求超时、网络失败、HTTP 错误，或模型返回空内容
    """
    url = f"{base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    cache_key = (base_url.rstrip("/"), model_name)
    learned = _LEARNED.get(cache_key)
    payload = _build_payload(
        model_name, system_prompt, user_message, max_output_tokens, extra_params, learned
    )

    own_client = client is None
    http = client or httpx.AsyncClient(timeout=timeout)
    swapped: set[str] = set()
    dropped: set[str] = set(learned["drop"]) if learned else set()
    try:
        for attempt in range(MAX_ADAPTATIONS + 1):
            try:
                response = await http.post(url, json=payload, headers=headers)
            except httpx.TimeoutException as e:
                raise RuntimeError(f"请求超时（{int(timeout)}秒）：{e}") from e
            except httpx.RequestError as e:
                raise RuntimeError(f"网络请求失败：{e}") from e

            if response.status_code < 400:
                break

            detail = response.text
            param = None
            if response.status_code in (400, 422) and attempt < MAX_ADAPTATIONS:
                param = find_unsupported_param(detail, payload)
            if param is None:
                raise RuntimeError(f"HTTP {response.status_code}: {detail}")

            was_token = param in TOKEN_PARAMS
            if not _apply_adaptation(payload, param, swapped):
                raise RuntimeError(f"HTTP {response.status_code}: {detail}")
            if not was_token:
                dropped.add(param)
            logger.warning(
                "LLM 请求参数 %s 不被模型 %s 接受，已自动调整后重试", param, model_name
            )
        else:  # pragma: no cover - 循环必然在 break 或 raise 中退出
            raise RuntimeError("LLM 请求参数自适应失败")
    finally:
        if own_client:
            await http.aclose()

    token_param = next((k for k in TOKEN_PARAMS if k in payload), None)
    if attempt > 0 or learned is not None:
        _LEARNED[cache_key] = {"token_param": token_param, "drop": dropped}

    data = response.json()
    choice = (data.get("choices") or [{}])[0]
    content = (choice.get("message") or {}).get("content")
    if not content:
        finish = choice.get("finish_reason")
        raise RuntimeError(
            f"模型未返回内容（finish_reason={finish}）。推理模型的输出上限包含推理 token，"
            "可调大 LLM_MAX_OUTPUT_TOKENS 或降低 reasoning_effort。"
        )
    return content
