import json
import sys

from clicker_runtime import load_runtime_context
import pyautogui_backend
import pywinauto_backend


def main():
    if len(sys.argv) < 2:
        print('Missing RuntimePath.', file=sys.stderr)
        sys.exit(1)

    try:
        context = load_runtime_context(sys.argv[1])
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)

    attempts = []
    automation_mode = (context.config.get('automationMode') or 'control-first').strip()
    backend_runners = [pywinauto_backend.run, pyautogui_backend.run] if automation_mode != 'coordinate-first' else [pyautogui_backend.run, pywinauto_backend.run]

    for backend_runner in backend_runners:
        try:
            result = backend_runner(context)
            print(json.dumps({
                'ok': True,
                **result,
                'attempts': attempts,
            }, ensure_ascii=False))
            sys.exit(0)
        except Exception as exc:
            attempts.append(str(exc))

    print(json.dumps({
        'ok': False,
        'attempts': attempts,
    }, ensure_ascii=False), file=sys.stderr)
    sys.exit(2)


if __name__ == '__main__':
    main()
