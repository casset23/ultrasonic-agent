import json
import time
from pathlib import Path

import pyperclip
from pywinauto import Desktop

DEBUG_PATH = Path(__file__).resolve().parent.parent / 'data' / 'last-pywinauto-controls.json'
ACTION_DEBUG_PATH = Path(__file__).resolve().parent.parent / 'data' / 'last-pywinauto-actions.json'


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
            return desktop.window(handle=hwnd)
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


def dump_window_controls(window, backend: str, note: str):
    controls = []
    for control in window.descendants():
        info = control.element_info
        try:
            rect = control.rectangle()
            rect_payload = {
                'left': rect.left,
                'top': rect.top,
                'right': rect.right,
                'bottom': rect.bottom,
            }
        except Exception:
            rect_payload = None

        controls.append({
            'name': getattr(info, 'name', '') or '',
            'class_name': getattr(info, 'class_name', '') or '',
            'control_type': getattr(info, 'control_type', '') or '',
            'automation_id': getattr(info, 'automation_id', '') or '',
            'rectangle': rect_payload,
        })

    DEBUG_PATH.write_text(json.dumps({
        'backend': backend,
        'note': note,
        'controls': controls,
    }, ensure_ascii=False, indent=2), encoding='utf-8')


def write_action_log(payload):
    ACTION_DEBUG_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')


def control_snapshot(control):
    info = control.element_info
    try:
        rect = control.rectangle()
        rect_payload = {
            'left': rect.left,
            'top': rect.top,
            'right': rect.right,
            'bottom': rect.bottom,
        }
    except Exception:
        rect_payload = None

    return {
        'name': getattr(info, 'name', '') or '',
        'class_name': getattr(info, 'class_name', '') or '',
        'control_type': getattr(info, 'control_type', '') or '',
        'automation_id': getattr(info, 'automation_id', '') or '',
        'rectangle': rect_payload,
    }


def focus_window(window, delay_seconds: float):
    try:
        window.restore()
    except Exception:
        pass
    window.set_focus()
    time.sleep(delay_seconds)


def collect_edit_controls(window):
    controls = []
    descendants = window.descendants()
    for control in descendants:
        info = control.element_info
        control_type = getattr(info, 'control_type', '') or ''
        class_name = getattr(info, 'class_name', '') or ''
        name = getattr(info, 'name', '') or ''
        rect = None
        try:
            rect = control.rectangle()
        except Exception:
            rect = None

        if not rect:
            continue

        width = rect.right - rect.left
        height = rect.bottom - rect.top
        area = width * height

        is_document_like = control_type in {'Edit', 'Document'} or 'Edit' in class_name or class_name == 'Text' or 'finding' in name.lower() or 'diagnosis' in name.lower()
        is_target_tk_editor = (
            class_name == 'TkChild'
            and rect.left >= 250
            and width >= 850
            and 110 <= height <= 420
            and rect.top >= 500
            and area >= 100000
        )

        if is_document_like or is_target_tk_editor:
            controls.append(control)
    return controls


def collect_button_controls(window):
    controls = []
    descendants = window.descendants()
    for control in descendants:
        info = control.element_info
        control_type = getattr(info, 'control_type', '') or ''
        class_name = getattr(info, 'class_name', '') or ''
        name = getattr(info, 'name', '') or ''
        rect = None
        try:
            rect = control.rectangle()
        except Exception:
            rect = None

        is_toolbar_button = class_name == 'Button' and rect and (rect.right - rect.left) >= 80 and 20 <= (rect.bottom - rect.top) <= 60
        if control_type == 'Button' or 'Button' in class_name or '确认' in name or '取消' in name or is_toolbar_button:
            controls.append(control)
    return controls


def sort_controls_top_to_bottom(controls):
    def rect_top(control):
        try:
            return control.rectangle().top
        except Exception:
            return 0
    return sorted(controls, key=rect_top)


def pick_distinct_edit_controls(controls):
    scored = []
    for control in controls:
        try:
            rect = control.rectangle()
        except Exception:
            continue

        width = rect.right - rect.left
        height = rect.bottom - rect.top
        score = 0
        if rect.left >= 250:
            score += 5
        if rect.top >= 500:
            score += 5
        if width >= 850:
            score += 4
        if 110 <= height <= 420:
            score += 4
        if rect.top >= 900:
            score += 1
        scored.append((score, rect.top, control))

    scored.sort(key=lambda item: (-item[0], item[1]))

    selected = []
    for _, _, control in scored:
        try:
            rect = control.rectangle()
        except Exception:
            continue

        overlaps_existing = False
        for existing in selected:
            existing_rect = existing.rectangle()
            vertical_overlap = min(rect.bottom, existing_rect.bottom) - max(rect.top, existing_rect.top)
            if vertical_overlap > 40:
                overlaps_existing = True
                break

        if not overlaps_existing:
            selected.append(control)

        if len(selected) >= 2:
            break

    return sort_controls_top_to_bottom(selected)


def set_control_text(control, text: str, delay_seconds: float):
    try:
        control.click_input()
        time.sleep(delay_seconds)
    except Exception:
        pass

    try:
        control.set_focus()
    except Exception:
        pass
    time.sleep(delay_seconds)

    try:
        control.wrapper_object().set_edit_text(text)
        time.sleep(delay_seconds)
        return
    except Exception:
        pass

    pyperclip.copy(text)
    try:
        control.type_keys('^a', pause=delay_seconds)
        control.type_keys('{BACKSPACE}', pause=delay_seconds)
        control.type_keys('^v', pause=delay_seconds)
        time.sleep(delay_seconds)
        return
    except Exception:
        try:
            control.click_input()
            time.sleep(delay_seconds)
            from pywinauto.keyboard import send_keys
            send_keys('^a{BACKSPACE}^v', pause=delay_seconds)
            time.sleep(delay_seconds)
            return
        except Exception as exc:
            raise RuntimeError(f'pywinauto failed to set control text: {exc}') from exc


def click_button(control, delay_seconds: float):
    try:
        control.invoke()
    except Exception:
        control.click_input()
    time.sleep(delay_seconds)


def run(context):
    title, class_name, process_id, hwnd = get_bound_window(context.config)
    if not title and not process_id and not hwnd:
        raise RuntimeError('Missing target window binding.')

    last_error = None
    for backend in ['win32']:
        action_log = {
            'backend': backend,
            'findingTarget': None,
            'diagnosisTarget': None,
            'confirmTarget': None,
            'steps': [],
        }
        try:
            window = connect_window(title, class_name, process_id, hwnd, backend)
            focus_window(window, context.delay_seconds)
            dump_window_controls(window, backend, 'connected-window')
            edit_controls = pick_distinct_edit_controls(collect_edit_controls(window))
            action_log['steps'].append({'stage': 'collect_edit_controls', 'count': len(edit_controls)})
            if len(edit_controls) < 2:
                raise RuntimeError(f'Not enough editable controls found by pywinauto backend={backend}. Debug: {DEBUG_PATH}')

            action_log['findingTarget'] = control_snapshot(edit_controls[0])
            action_log['diagnosisTarget'] = control_snapshot(edit_controls[1])
            set_control_text(edit_controls[0], context.payload.get('finding', ''), context.delay_seconds)
            action_log['steps'].append({'stage': 'finding_written'})
            set_control_text(edit_controls[1], context.payload.get('conclusion', ''), context.delay_seconds)
            action_log['steps'].append({'stage': 'diagnosis_written'})

            if context.auto_confirm:
                buttons = sort_controls_top_to_bottom(collect_button_controls(window))
                action_log['steps'].append({'stage': 'collect_buttons', 'count': len(buttons)})
                if buttons:
                    confirm_button = None
                    for button in buttons:
                        try:
                            text = button.window_text() or ''
                            if '确认' in text:
                                confirm_button = button
                                break
                        except Exception:
                            continue
                    if not confirm_button:
                        toolbar_buttons = []
                        for button in buttons:
                            try:
                                rect = button.rectangle()
                                if rect.top <= 260:
                                    toolbar_buttons.append(button)
                            except Exception:
                                continue
                        if toolbar_buttons:
                            toolbar_buttons.sort(key=lambda item: item.rectangle().left)
                            confirm_button = toolbar_buttons[0]
                    if confirm_button or buttons:
                        action_log['confirmTarget'] = control_snapshot(confirm_button or buttons[0])
                        click_button(confirm_button or buttons[0], context.delay_seconds)
                        action_log['steps'].append({'stage': 'confirm_clicked'})

            write_action_log(action_log)
            return {
                'backend': 'pywinauto',
                'backend_mode': backend,
                'message': '已通过 pywinauto 控件自动化完成填入。',
            }
        except Exception as exc:
            action_log['steps'].append({'stage': 'error', 'message': str(exc)})
            write_action_log(action_log)
            last_error = exc

    raise RuntimeError(str(last_error) if last_error else 'pywinauto backend failed.')
