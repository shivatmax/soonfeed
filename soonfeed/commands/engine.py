"""`soonfeed engine`: see, choose and test the writing engine (one choice for the whole app)."""

from __future__ import annotations

from .. import engine


def run(a) -> None:
    from ..cli import out
    if a.action == "use" and not a.name:
        raise engine.EngineError(f"Say which one: {', '.join(engine.ENGINES)}, or none to clear the choice.")
    if a.action == "use":
        engine.save_config({"engine": "" if a.name == "none" else a.name, "model": a.model, "base_url": a.base_url,
                            "key_env": a.key_env, "keychain": a.keychain})
    if a.action == "test":
        result = engine.test()
        if not result["ok"]:
            raise RuntimeError(result["message"])
        out(result)
        return
    out(engine.status() | ({"detected": engine.detect()} if a.action == "status" else {}))


def add(sub) -> None:
    s = sub.add_parser("engine", help="choose the AI that writes: status, use, test")
    s.add_argument("action", nargs="?", default="status", choices=("status", "use", "test"))
    s.add_argument("name", nargs="?", choices=(*engine.ENGINES, "none"))
    s.add_argument("--model", default="")
    s.add_argument("--base-url", default="")
    s.add_argument("--key-env", default="", help="NAME of the environment variable holding the key")
    s.add_argument("--keychain", action="store_true", help="read the key from the macOS Keychain (service soonfeed)")
    s.set_defaults(fn=run)
