#!/usr/bin/env python
"""把一个已整理好的 SQLite 数据库导出为公开 Demo 种子（seed/demo.sql 与 LLM 分析报告）。

用法：
    python scripts/export_demo_seed.py /path/to/annotations.db [--out DIR]

导出规则：
- 不导出 llm_analysis_cache（报告单独写成 seed/llm-analysis-2026-06-15_{zh,en}.md）；
- 不导出 system_configs 中任何 llm_* 配置（密钥/地址/模型由环境变量或首次启动时写入）；
- 导出后扫描疑似密钥（sk-…）与内网 IP，命中则中止并删除输出。
"""

import re
import sqlite3
import sys
from pathlib import Path

SEED_DIR = Path(__file__).resolve().parent.parent / "seed"
SKIP_TABLES = {"llm_analysis_cache", "sqlite_sequence"}
REPORT_FILES = {
    "zh": "llm-analysis-2026-06-15_zh.md",
    "en": "llm-analysis-2026-06-15_en.md",
}
SENSITIVE_PATTERNS = {
    "api key": re.compile(r"sk-[A-Za-z0-9]{8,}"),
    "private ip": re.compile(
        r"\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b"
    ),
    "public ip:port": re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}\b"),
}


def _quote(value) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, bytes):
        return "X'" + value.hex() + "'"
    return "'" + str(value).replace("'", "''") + "'"


def dump_sql(conn: sqlite3.Connection) -> str:
    lines = ["PRAGMA foreign_keys=OFF;", "BEGIN TRANSACTION;"]
    tables = conn.execute(
        "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid"
    ).fetchall()
    for name, create_sql in tables:
        lines.append(create_sql + ";")
        if name in SKIP_TABLES:
            continue
        where = ""
        if name == "system_configs":
            where = " WHERE \"key\" NOT LIKE 'llm\\_%' ESCAPE '\\'"
        for row in conn.execute(f'SELECT * FROM "{name}"{where} ORDER BY 1'):
            values = ",".join(_quote(v) for v in row)
            lines.append(f'INSERT INTO "{name}" VALUES({values});')
    for (create_sql,) in conn.execute(
        "SELECT sql FROM sqlite_master WHERE type IN ('index','trigger') AND sql IS NOT NULL"
    ):
        lines.append(create_sql + ";")
    lines.append("COMMIT;")
    return "\n".join(lines) + "\n"


def scan(label: str, text: str) -> list[str]:
    hits = []
    for kind, pattern in SENSITIVE_PATTERNS.items():
        for match in pattern.finditer(text):
            hits.append(f"{label}: {kind}: {match.group(0)[:6]}…")
    return hits


def main() -> int:
    global SEED_DIR
    args = sys.argv[1:]
    if "--out" in args:  # 可选：写到其他目录（用于试运行）
        idx = args.index("--out")
        SEED_DIR = Path(args[idx + 1])
        del args[idx : idx + 2]
    if len(args) != 1:
        print(__doc__)
        return 2
    db_path = Path(args[0])
    if not db_path.exists():
        print(f"数据库不存在: {db_path}")
        return 2

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    sql_text = dump_sql(conn)
    reports = {
        lang: conn.execute(
            "SELECT analysis_text FROM llm_analysis_cache WHERE language=? "
            "AND project_id=(SELECT MIN(id) FROM projects) ORDER BY updated_at DESC LIMIT 1",
            (lang,),
        ).fetchone()
        for lang in REPORT_FILES
    }
    notes_count = conn.execute(
        "SELECT COUNT(*) FROM annotation_results r JOIN datasets d ON d.id = r.dataset_id "
        "WHERE d.project_id=(SELECT MIN(id) FROM projects) AND r.notes IS NOT NULL AND TRIM(r.notes) <> ''"
    ).fetchone()[0]
    conn.close()

    hits = scan("demo.sql", sql_text)
    for lang, row in reports.items():
        if row:
            hits += scan(REPORT_FILES[lang], row[0])
    if hits:
        print("发现疑似敏感信息，已中止（未写入任何文件）：")
        print("\n".join(hits))
        return 1

    SEED_DIR.mkdir(parents=True, exist_ok=True)
    (SEED_DIR / "demo.sql").write_text(sql_text, encoding="utf-8", newline="\n")
    print(f"已写入 {SEED_DIR / 'demo.sql'} ({len(sql_text)} 字符)")
    for lang, row in reports.items():
        if row:
            (SEED_DIR / REPORT_FILES[lang]).write_text(row[0], encoding="utf-8", newline="\n")
            print(f"已写入 {REPORT_FILES[lang]} ({len(row[0])} 字符)")
        else:
            print(f"缓存中没有 {lang} 报告，保留原文件")
    print(f"备注数: {notes_count}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
