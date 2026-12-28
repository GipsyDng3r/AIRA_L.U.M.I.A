from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings

_engine: AsyncEngine | None = None
_maker: async_sessionmaker[AsyncSession] | None = None


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        # hide_parameters : les valeurs SQL (donc les contenus) n'apparaissent jamais dans les erreurs.
        _engine = create_async_engine(
            get_settings().database_url.get_secret_value(), pool_pre_ping=True, hide_parameters=True,
            # L'écran d'accueil lance une dizaine de demandes à la fois. Ouvrir une connexion coûte cher sur une petite
            # machine : on les garde, et on reprend d'abord la plus récente, dont le cache est chaud.
            pool_size=12, max_overflow=6, pool_use_lifo=True,
        )  # fmt: skip
    return _engine


def session_maker() -> async_sessionmaker[AsyncSession]:
    global _maker
    if _maker is None:
        _maker = async_sessionmaker(get_engine(), expire_on_commit=False)
    return _maker


async def get_db() -> AsyncIterator[AsyncSession]:
    async with session_maker()() as session:
        yield session


async def dispose_engine() -> None:
    global _engine, _maker
    if _engine is not None:
        await _engine.dispose()
    _engine, _maker = None, None
