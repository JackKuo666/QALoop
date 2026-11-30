"""LLM 客户端参数自适应测试（仅依赖 httpx 与标准库）

运行：在 platform 目录下执行 ``python -m unittest discover -s tests -v``
"""

import asyncio
import json
import unittest

import httpx

from qa_annotate.services import llm_client


def _error(message: str, param: str | None = None, code: str = "unsupported_parameter"):
    body = {"error": {"message": message, "type": "invalid_request_error", "param": param, "code": code}}
    return httpx.Response(400, json=body)


def _ok(content: str = "ok") -> httpx.Response:
    return httpx.Response(
        200, json={"choices": [{"message": {"content": content}, "finish_reason": "stop"}]}
    )


class FakeGateway:
    """记录请求体，并按 handler 规则返回响应。"""

    def __init__(self, handler):
        self.handler = handler
        self.requests: list[dict] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content)
        self.requests.append(payload)
        return self.handler(payload)

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self))


def call(gateway: FakeGateway, **kwargs) -> str:
    async def run() -> str:
        async with gateway.client() as client:
            return await llm_client.chat_completion(
                api_key="k",
                base_url="http://gateway.test/v1",
                model_name=kwargs.pop("model_name", "model-a"),
                system_prompt="s",
                user_message="u",
                client=client,
                **kwargs,
            )

    return asyncio.run(run())


class LlmClientTests(unittest.TestCase):
    def setUp(self):
        llm_client._LEARNED.clear()

    def test_default_payload_has_only_minimal_params(self):
        gw = FakeGateway(lambda p: _ok())
        self.assertEqual(call(gw), "ok")
        self.assertEqual(len(gw.requests), 1)
        payload = gw.requests[0]
        self.assertEqual(set(payload), {"model", "messages", "max_completion_tokens"})
        self.assertEqual(payload["max_completion_tokens"], 4096)
        self.assertNotIn("temperature", payload)

    def test_temperature_rejected_is_dropped_and_remembered(self):
        def handler(p):
            if "temperature" in p:
                return _error(
                    "Unsupported value: 'temperature' does not support 0.7 with this model.",
                    param="temperature",
                    code="unsupported_value",
                )
            return _ok()

        gw = FakeGateway(handler)
        extras = {"temperature": 0.7}
        self.assertEqual(call(gw, extra_params=extras), "ok")
        self.assertEqual(len(gw.requests), 2)
        self.assertNotIn("temperature", gw.requests[1])
        # 第二次调用直接使用已学到的参数，不再多一次失败往返
        self.assertEqual(call(gw, extra_params=extras), "ok")
        self.assertEqual(len(gw.requests), 3)
        self.assertNotIn("temperature", gw.requests[2])

    def test_temperature_kept_when_model_accepts_it(self):
        gw = FakeGateway(lambda p: _ok())
        call(gw, extra_params={"temperature": 0.7}, model_name="model-b")
        self.assertEqual(len(gw.requests), 1)
        self.assertEqual(gw.requests[0]["temperature"], 0.7)

    def test_max_completion_tokens_rejected_swaps_to_max_tokens(self):
        def handler(p):
            if "max_completion_tokens" in p:
                return _error(
                    "Unsupported parameter: 'max_completion_tokens'.", param="max_completion_tokens"
                )
            return _ok()

        gw = FakeGateway(handler)
        self.assertEqual(call(gw, max_output_tokens=1234), "ok")
        self.assertEqual(len(gw.requests), 2)
        self.assertEqual(gw.requests[1]["max_tokens"], 1234)
        self.assertNotIn("max_completion_tokens", gw.requests[1])

    def test_max_tokens_rejected_in_extra_params_swaps_to_max_completion_tokens(self):
        def handler(p):
            if "max_tokens" in p:
                return _error(
                    "Unsupported parameter: 'max_tokens' is not supported with this model. "
                    "Use 'max_completion_tokens' instead.",
                    param="max_tokens",
                )
            return _ok()

        gw = FakeGateway(handler)
        self.assertEqual(call(gw, extra_params={"max_tokens": 777}), "ok")
        self.assertEqual(gw.requests[-1]["max_completion_tokens"], 777)
        self.assertNotIn("max_tokens", gw.requests[-1])

    def test_error_message_without_param_field_is_still_parsed(self):
        def handler(p):
            if "reasoning_effort" in p:
                return httpx.Response(
                    400, json={"error": {"message": "Unsupported value: 'reasoning_effort' is invalid."}}
                )
            return _ok()

        gw = FakeGateway(handler)
        self.assertEqual(call(gw, extra_params={"reasoning_effort": "none"}), "ok")
        self.assertNotIn("reasoning_effort", gw.requests[-1])

    def test_unrelated_400_is_raised_without_retry(self):
        gw = FakeGateway(lambda p: httpx.Response(400, json={"error": {"message": "Invalid API key"}}))
        with self.assertRaises(RuntimeError) as ctx:
            call(gw)
        self.assertIn("HTTP 400", str(ctx.exception))
        self.assertEqual(len(gw.requests), 1)

    def test_server_error_is_raised_without_retry(self):
        gw = FakeGateway(lambda p: httpx.Response(500, text="boom"))
        with self.assertRaises(RuntimeError) as ctx:
            call(gw)
        self.assertIn("HTTP 500", str(ctx.exception))
        self.assertEqual(len(gw.requests), 1)

    def test_model_and_messages_cannot_be_overridden_by_extra_params(self):
        extras = llm_client.parse_extra_params(
            '{"model": "evil", "messages": [], "reasoning_effort": "low"}'
        )
        self.assertEqual(extras, {"reasoning_effort": "low"})

    def test_invalid_extra_params_are_ignored(self):
        self.assertEqual(llm_client.parse_extra_params("not json"), {})
        self.assertEqual(llm_client.parse_extra_params("[1, 2]"), {})
        self.assertEqual(llm_client.parse_extra_params(""), {})
        self.assertEqual(llm_client.parse_extra_params(None), {})

    def test_empty_content_raises_helpful_error(self):
        gw = FakeGateway(
            lambda p: httpx.Response(
                200, json={"choices": [{"message": {"content": None}, "finish_reason": "length"}]}
            )
        )
        with self.assertRaises(RuntimeError) as ctx:
            call(gw)
        self.assertIn("finish_reason=length", str(ctx.exception))

    def test_adaptation_is_bounded(self):
        # 每次都拒绝一个新的可选参数：最多自适应 MAX_ADAPTATIONS 次，随后抛出错误
        names = [f"opt{i}" for i in range(10)]

        def handler(p):
            for n in names:
                if n in p:
                    return _error(f"Unsupported parameter: '{n}'.", param=n)
            return _ok()

        gw = FakeGateway(handler)
        with self.assertRaises(RuntimeError):
            call(gw, extra_params={n: 1 for n in names})
        self.assertEqual(len(gw.requests), llm_client.MAX_ADAPTATIONS + 1)


if __name__ == "__main__":
    unittest.main()
