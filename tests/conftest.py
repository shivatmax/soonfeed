import pytest

from soonfeed import db, workspace


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    """Every test gets its own empty home folder: tests never see real projects."""
    monkeypatch.setenv("SOONFEED_HOME", str(tmp_path / "home"))
    yield tmp_path / "home"
    db.close_all()


@pytest.fixture
def ws(home):
    return workspace.create("Acorn", tz="Asia/Kolkata", about="A notes app")


@pytest.fixture
def con(ws):
    return db.connect(ws)


@pytest.fixture
def picture(tmp_path):
    from PIL import Image
    p = tmp_path / "shot.png"
    Image.new("RGB", (320, 180), (20, 120, 90)).save(p)
    return p


@pytest.fixture
def client(ws):
    from fastapi.testclient import TestClient

    from soonfeed.server import create_app
    with TestClient(create_app()) as c:
        yield c
