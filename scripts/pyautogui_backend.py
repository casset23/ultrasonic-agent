import ctypes
import json
import time
from pathlib import Path

import pyautogui
import pyperclip
from pywinauto import Desktop

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.15
DEBUG_PATH = Path(__file__).resolve().parent.parent / 'data' / 'last-pyautogui-clicks.json'


class RECT(ctypes.Structure):
    _fields_ = [('left', ctypes.c_long), ('top', ctypes.c_long), ('right', ctypes.c_long), ('bottom', ctypes.c_long)]


def get_bound_window(config):
    bound_window = config.get('boundWindow') or {}
    title = config.get('targetWindowTitle') or bound_window.get('title') or ''
    class_name = bound_window.get('className') or None
    process_id = bound_window.get('processId') or None
    hwnd = bound_window.get('hwnd') or None
    if process_id not in (None, ''):
        try:
            process_id = int(process_id)
        except ValueError:
            process_id = None
    if hwnd not in (None, ''):
        try:
            hwnd = int(hwnd)
        except ValueError:
            hwnd = None
    return title, class_name, process_id, hwnd


def connect_window(title: str, class_name: str | None, process_id: int | None, hwnd: int | None, backend: str):
    desktop = Desktop(backend=backend)

    if hwnd:
        try:
            candidate = desktop.window(handle=hwnd)
            candidate.window_text()
            return candidate
        except Exception:
            pass

    candidates = []
    for window in desktop.windows():
        element_info = window.element_info
        window_text = window.window_text() or ''
        class_candidate = getattr(element_info, 'class_name', '') or ''
        pid_candidate = getattr(element_info, 'process_id', None)

        if title and title not in window_text and title != window_text:
            continue
        if class_name and class_name != class_candidate:
            continue
        if process_id and process_id != pid_candidate:
            continue

        candidates.append(window)

    if not candidates:
        raise RuntimeError('Window not found. Please re-bind target window.')

    candidates.sort(key=lambda window: len(window.window_text() or ''))
    return candidates[0]


def write_debug_log(payload):
    DEBUG_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')


def get_cursor_position():
    x, y = pyautogui.position()
    return {'x': int(x), 'y': int(y)}


def get_screen_point(point: dict, rect, coordinate_mode: str):
    recorded_screen_x = point.get('recordedScreenX')
    recorded_screen_y = point.get('recordedScreenY')
    recorded_window_left = point.get('recordedWindowLeft')
    recorded_window_top = point.get('recordedWindowTop')

    if coordinate_mode == 'window-relative' and recorded_screen_x is not None and recorded_screen_y is not None and recorded_window_left is not None and recorded_window_top is not None:
        delta_x = int(recorded_screen_x) - int(recorded_window_left)
        delta_y = int(recorded_screen_y) - int(recorded_window_top)
        return int(rect.left) + delta_x, int(rect.top) + delta_y

    x = int(point['x'])
    y = int(point['y'])
    if coordinate_mode == 'window-relative':
        return rect.left + x, rect.top + y
    return x, y


def focus_window(window, delay_seconds: float):
    try:
        window.restore()
    except Exception:
        pass
    try:
        window.set_focus()
    except Exception:
        pass
    time.sleep(delay_seconds)


def click_point(x: int, y: int, delay_seconds: float, repeat: int = 2):
    trace = {
        'beforeMove': get_cursor_position(),
        'target': {'x': int(x), 'y': int(y)},
        'repeat': repeat,
        'samples': [],
    }
    pyautogui.moveTo(x=x, y=y, duration=0.12)
    time.sleep(max(delay_seconds, 0.12))
    trace['afterMove'] = get_cursor_position()

    for index in range(repeat):
        pyautogui.mouseDown(x=x, y=y)
        time.sleep(0.03)
        pyautogui.mouseUp(x=x, y=y)
        time.sleep(delay_seconds)
        trace['samples'].append({
            'index': index,
            'afterClick': get_cursor_position(),
        })

    trace['final'] = get_cursor_position()
    return trace


def click_precise_point(x: int, y: int, settle_seconds: float):
    trace = {
        'beforeMove': get_cursor_position(),
        'target': {'x': int(x), 'y': int(y)},
    }
    pyautogui.moveTo(x=x, y=y, duration=0.12)
    time.sleep(max(settle_seconds, 0.12))
    trace['afterMove'] = get_cursor_position()
    pyautogui.mouseDown(x=x, y=y)
    time.sleep(0.03)
    pyautogui.mouseUp(x=x, y=y)
    time.sleep(max(settle_seconds, 0.12))
    trace['afterClick'] = get_cursor_position()
    return trace


def clear_and_paste_text(text: str, clear_before_paste: bool, delay_seconds: float):
    if clear_before_paste:
        pyautogui.hotkey('ctrl', 'a')
        time.sleep(delay_seconds)
        pyautogui.press('backspace')
        time.sleep(delay_seconds)

    pyperclip.copy(text)
    time.sleep(delay_seconds)
    pyautogui.hotkey('ctrl', 'v')
    time.sleep(delay_seconds)


def paste_into_point(window, point: dict, text: str, rect, coordinate_mode: str, clear_before_paste: bool, delay_seconds: float, debug_steps: list, step_name: str):
    x, y = get_screen_point(point, rect, coordinate_mode)
    step_debug = {
        'step': step_name,
        'recordedPoint': point,
        'resolvedScreenPoint': {'x': x, 'y': y},
    }
    debug_steps.append(step_debug)
    focus_window(window, delay_seconds)
    step_debug['focusAfter'] = get_cursor_position()
    step_debug['mouseTrace'] = click_point(x, y, delay_seconds)
    time.sleep(delay_seconds * 2)
    step_debug['beforePaste'] = get_cursor_position()
    clear_and_paste_text(text, clear_before_paste, delay_seconds)
    step_debug['afterPaste'] = get_cursor_position()


def click_confirm(window, point: dict, rect, coordinate_mode: str, delay_seconds: float, debug_steps: list):
    x, y = get_screen_point(point, rect, coordinate_mode)
    step_debug = {
        'step': 'confirm_click',
        'recordedPoint': point,
        'resolvedScreenPoint': {'x': x, 'y': y},
        'mode': 'precise_single_click',
    }
    debug_steps.append(step_debug)
    focus_window(window, delay_seconds)
    step_debug['focusAfter'] = get_cursor_position()
    step_debug['mouseTrace'] = click_precise_point(x, y, min(delay_seconds, 0.18))


def get_runtime_rect_by_hwnd(hwnd: int):
    if not hwnd:
        return None
    user32 = ctypes.windll.user32
    rect = RECT()
    if not user32.GetWindowRect(int(hwnd), ctypes.byref(rect)):
        return None
    return type('ReferenceRect', (), {
        'left': int(rect.left),
        'top': int(rect.top),
        'right': int(rect.right),
        'bottom': int(rect.bottom),
    })()


def get_reference_rect(context, window):
    bound_window = context.config.get('boundWindow') or {}
    hwnd = bound_window.get('hwnd')
    if hwnd not in (None, ''):
        try:
            runtime_rect = get_runtime_rect_by_hwnd(int(hwnd))
            if runtime_rect:
                return runtime_rect
        except Exception:
            pass

    runtime_rect = window.rectangle()
    return type('ReferenceRect', (), {
        'left': int(runtime_rect.left),
        'top': int(runtime_rect.top),
        'right': int(runtime_rect.right),
        'bottom': int(runtime_rect.bottom),
    })()


def run(context):
    title, class_name, process_id, hwnd = get_bound_window(context.config)
    if not title and not process_id and not hwnd:
        raise RuntimeError('Missing target window binding.')

    payload = context.payload or {}
    test_confirm_only = bool(payload.get('__testConfirmOnly'))
    last_error = None
    for backend in ['uia', 'win32']:
        debug_payload = {
            'backend': backend,
            'coordinateMode': context.coordinate_mode,
            'boundWindow': context.config.get('boundWindow'),
            'initialCursor': get_cursor_position(),
            'steps': [],
            'testConfirmOnly': test_confirm_only,
        }
        try:
            window = connect_window(title, class_name, process_id, hwnd, backend)
            rect = get_reference_rect(context, window)
            runtime_rect = window.rectangle()
            debug_payload['connectedWindow'] = {
                'title': window.window_text() or '',
                'runtimeRect': {
                    'left': runtime_rect.left,
                    'top': runtime_rect.top,
                    'right': runtime_rect.right,
                    'bottom': runtime_rect.bottom,
                },
                'referenceRect': {
                    'left': rect.left,
                    'top': rect.top,
                    'right': rect.right,
                    'bottom': rect.bottom,
                },
            }

            if test_confirm_only:
                if not context.config.get('confirmPoint'):
                    raise RuntimeError('Missing confirm point.')
                click_confirm(window, context.config['confirmPoint'], rect, context.coordinate_mode, context.delay_seconds, debug_payload['steps'])
                debug_payload['finalCursor'] = get_cursor_position()
                write_debug_log(debug_payload)
                return {
                    'backend': 'pyautogui',
                    'backend_mode': backend,
                    'message': '已执行确认按钮点位测试。',
                }

            paste_into_point(window, context.config['findingPoint'], context.payload.get('finding', ''), rect, context.coordinate_mode, context.clear_before_paste, context.delay_seconds, debug_payload['steps'], 'finding_click')
            time.sleep(context.delay_seconds * 2)
            paste_into_point(window, context.config['conclusionPoint'], context.payload.get('conclusion', ''), rect, context.coordinate_mode, context.clear_before_paste, context.delay_seconds, debug_payload['steps'], 'conclusion_click')

            if context.auto_confirm and context.config.get('confirmPoint'):
                click_confirm(window, context.config['confirmPoint'], rect, context.coordinate_mode, context.delay_seconds, debug_payload['steps'])

            debug_payload['finalCursor'] = get_cursor_position()
            write_debug_log(debug_payload)
            return {
                'backend': 'pyautogui',
                'backend_mode': backend,
                'message': '已通过 pyautogui 坐标自动化完成填入。',
            }
        except Exception as exc:
            debug_payload['error'] = str(exc)
            debug_payload['finalCursor'] = get_cursor_position()
            write_debug_log(debug_payload)
            last_error = exc

    raise RuntimeError(str(last_error) if last_error else 'pyautogui backend failed.')
