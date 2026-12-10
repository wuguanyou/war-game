"""Run the Python backend with optional settings from the existing Windows setup."""
import argparse
import json
import os

import uvicorn

from .database import ROOT

MYSQL_KEYS = ("MYSQL_HOST", "MYSQL_PORT", "MYSQL_DATABASE", "MYSQL_USER", "MYSQL_PASSWORD")


def main():
    parser = argparse.ArgumentParser(description="風起群島 Python server")
    parser.add_argument("--host", default=os.getenv("HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=os.getenv("PORT", "8080"))
    parser.add_argument("--mysql-config", action="store_true", help="使用 npm run setup:mysql 產生的 .env.mysql.json")
    args = parser.parse_args()
    if args.mysql_config:
        try:
            config = json.loads((ROOT / ".env.mysql.json").read_text(encoding="utf-8-sig"))
            if not isinstance(config, dict) or any(not isinstance(config.get(key), str) for key in MYSQL_KEYS):
                raise ValueError
        except (OSError, ValueError):
            parser.error("無法讀取 .env.mysql.json，請確認 npm run setup:mysql 已完成。")
        for key in MYSQL_KEYS:
            os.environ[key] = config[key]
    uvicorn.run("python_backend.main:app", host=args.host, port=args.port, ws_max_size=100_000)


if __name__ == "__main__":
    main()
