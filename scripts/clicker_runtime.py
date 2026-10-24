from dataclasses import dataclass
from pathlib import Path
import json
import sys


@dataclass
class RuntimeContext:
    runtime_path: Path
    config: dict
    payload: dict
    delay_seconds: float
    coordinate_mode: str
    clear_before_paste: bool
    auto_confirm: bool


def load_runtime_context(runtime_path_value: str) -> RuntimeContext:
    runtime_path = Path(runtime_path_value)
    if not runtime_path.exists():
        raise RuntimeError('Runtime file not found.')

    runtime = json.loads(runtime_path.read_text(encoding='utf-8'))
    config = runtime.get('config') or {}
    payload = runtime.get('payload') or {}

    if not config.get('findingPoint') or not config.get('conclusionPoint'):
        raise RuntimeError('Missing finding or conclusion point.')

    delay_seconds = max(int(config.get('delayMs') or 0), 600) / 1000.0

    return RuntimeContext(
        runtime_path=runtime_path,
        config=config,
        payload=payload,
        delay_seconds=delay_seconds,
        coordinate_mode=config.get('coordinateMode') or 'window-relative',
        clear_before_paste=bool(config.get('clearBeforePaste')),
        auto_confirm=bool(config.get('autoConfirm')),
    )


def main():
    if len(sys.argv) < 2:
        raise RuntimeError('Missing RuntimePath.')
    return load_runtime_context(sys.argv[1])
