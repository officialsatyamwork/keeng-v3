from app.core.config import Settings


def test_production_public_api_origin_uses_manage_domain():
    settings = Settings(
        jwt_secret="production-secret-key-must-be-32-chars-min",
        environment="production",
        public_api_url=None,
    )
    assert settings.public_api_origin("http://localhost:8000") == "https://manage.keeng.app"
    assert settings.public_api_origin("http://127.0.0.1:8000") == "https://manage.keeng.app"
    assert settings.public_api_origin("http://api:8000") == "https://manage.keeng.app"
    assert settings.public_api_origin("http://manage.keeng.app") == "https://manage.keeng.app"


def test_production_public_api_origin_keeps_configured_https_domain():
    settings = Settings(
        jwt_secret="production-secret-key-must-be-32-chars-min",
        environment="production",
        public_api_url="https://manage.keeng.app/",
    )
    assert settings.public_api_origin("http://localhost:8000") == "https://manage.keeng.app"


def test_local_public_api_origin_keeps_request_host():
    settings = Settings(
        jwt_secret="production-secret-key-must-be-32-chars-min",
        environment="development",
        public_api_url=None,
    )
    assert settings.public_api_origin("http://localhost:8000") == "http://localhost:8000"
