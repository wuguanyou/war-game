"""Public identity validation shared by HTTP and WebSocket."""
import re


def safe_name(value):
    return re.sub(r"[<>\x00-\x1f]", "", value if isinstance(value, str) else "")[:16] or "玩家"


def avatar(value):
    if isinstance(value, str) and len(value) <= 60000 and re.fullmatch(
        r"(compass|sword|shield|crown|leaf|anchor):(mint|blue|rose|gold|violet)|commander:(captain|scout|observer|guardian|engineer|medic)|data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}", value
    ):
        return value
    return "compass:mint"
