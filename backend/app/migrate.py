"""Applique les migrations de l'application puis celles des points de reprise LangGraph."""

import asyncio
from pathlib import Path

from alembic import command
from alembic.config import Config
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

from app.core.config import get_settings


async def setup_checkpoints() -> None:
    async with AsyncPostgresSaver.from_conn_string(get_settings().psycopg_url) as saver:
        await saver.setup()


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "migrations"))
    command.upgrade(config, "head")
    asyncio.run(setup_checkpoints())


if __name__ == "__main__":
    main()
