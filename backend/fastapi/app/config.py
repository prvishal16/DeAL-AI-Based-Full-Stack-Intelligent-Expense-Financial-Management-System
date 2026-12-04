from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", case_sensitive=False)

    environment: str = "development"
    port: int = 8000
    mongodb_uri: str = ""
    jwt_access_secret: str = "dev-access-secret-change-me"
    jwt_refresh_secret: str = "dev-refresh-secret-change-me"
    jwt_access_expires_minutes: int = 15
    jwt_refresh_expires_days: int = 7
    frontend_url: str = "http://localhost:5173"
    stripe_secret_key: str = ""
    stripe_webhook_secret: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()

if settings.environment.strip().lower() == "production":
    if not settings.mongodb_uri:
        raise RuntimeError("MONGODB_URI is required in production.")
    if settings.jwt_access_secret == "dev-access-secret-change-me":
        raise RuntimeError("JWT_ACCESS_SECRET must be changed in production.")
    if settings.jwt_refresh_secret == "dev-refresh-secret-change-me":
        raise RuntimeError("JWT_REFRESH_SECRET must be changed in production.")


def allowed_origins() -> list[str]:
    origins = {
        origin.strip().rstrip("/")
        for origin in settings.frontend_url.split(",")
        if origin.strip()
    }
    origins.update({"http://localhost:5173", "http://127.0.0.1:5173"})
    return sorted(origins)
