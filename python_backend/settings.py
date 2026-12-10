"""Lifecycle policy, separate from gameplay balance."""
from dataclasses import dataclass


@dataclass(frozen=True)
class RuntimeSettings:
    tick_seconds: float = .1
    countdown_seconds: float = 3.5
    reconnect_seconds: float = 120
    waiting_room_seconds: float = 1800
    finished_room_seconds: float = 300


DEFAULT_SETTINGS = RuntimeSettings()
