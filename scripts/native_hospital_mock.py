import tkinter as tk
from tkinter import ttk


class NativeHospitalMockApp:
    def __init__(self):
        self.root = tk.Tk()
        self.root.title('超声检查报告编辑')
        self.root.geometry('1040x820')
        self.root.configure(bg='#d8d4e5')

        self.saved_message = tk.StringVar(value='待自动化验证')
        self.confirmed = False
        self.finding_text = None
        self.diagnosis_text = None
        self._build_ui()

    def _build_ui(self):
        title_bar = tk.Frame(self.root, bg='#c9c4d6', height=32)
        title_bar.pack(fill='x')
        title_bar.pack_propagate(False)
        tk.Label(title_bar, text='超声检查报告编辑', bg='#c9c4d6', fg='#1f1f1f', font=('Microsoft YaHei', 10, 'bold')).pack(side='left', padx=10)

        toolbar = tk.Frame(self.root, bg='#cec9dc', height=44)
        toolbar.pack(fill='x', padx=6, pady=(2, 4))
        toolbar.pack_propagate(False)
        for label in ['刷新', '模板', '上一例', '下一例', '打印']:
            ttk.Button(toolbar, text=label).pack(side='left', padx=4, pady=4)
        ttk.Separator(toolbar, orient='vertical').pack(side='left', fill='y', padx=10, pady=6)
        self.confirm_button = tk.Button(
            toolbar,
            text='确认保存',
            name='confirm_button',
            command=self.handle_confirm,
            width=12,
            bg='#2563eb',
            fg='white',
            activebackground='#1d4ed8',
            activeforeground='white',
            relief='raised',
            bd=2,
            font=('Microsoft YaHei', 10, 'bold'),
        )
        self.confirm_button.pack(side='left', padx=4, pady=4)
        self.cancel_button = tk.Button(
            toolbar,
            text='取消清空',
            name='cancel_button',
            command=self.handle_cancel,
            width=12,
            bg='#f3f4f6',
            fg='#111827',
            activebackground='#e5e7eb',
            relief='raised',
            bd=2,
            font=('Microsoft YaHei', 10),
        )
        self.cancel_button.pack(side='left', padx=4, pady=4)

        table_frame = tk.Frame(self.root, bg='#eeeaf4', bd=1, relief='solid')
        table_frame.pack(fill='x', padx=8, pady=(0, 8))
        columns = ('检查号', '姓名', '性别', '年龄', '检查部位', '申请科室', '检查时间')
        tree = ttk.Treeview(table_frame, columns=columns, show='headings', height=7)
        for column in columns:
            tree.heading(column, text=column)
            tree.column(column, width=120, anchor='w')
        for idx in range(5):
            tree.insert('', 'end', values=(f'2026050{idx + 1}', '测试患者', '女' if idx % 2 == 0 else '男', 35 + idx, '甲状腺', '门诊', '2026-05-06'))
        tree.pack(fill='x', padx=4, pady=4)

        editor_frame = tk.Frame(self.root, bg='#ded9e9', height=420)
        editor_frame.pack(fill='both', expand=True, padx=8, pady=(0, 8))
        editor_frame.pack_propagate(False)
        editor_frame.grid_columnconfigure(1, weight=1)
        editor_frame.grid_rowconfigure(0, weight=3, minsize=250)
        editor_frame.grid_rowconfigure(1, weight=1, minsize=120)

        tk.Label(editor_frame, text='超声所见', bg='#d1ccde', width=10, anchor='n', font=('Microsoft YaHei', 10, 'bold')).grid(row=0, column=0, sticky='nsew')
        self.finding_text = tk.Text(editor_frame, wrap='word', font=('SimSun', 11), undo=True, name='finding_text')
        self.finding_text.grid(row=0, column=1, sticky='nsew')

        tk.Label(editor_frame, text='超声诊断', bg='#d1ccde', width=10, anchor='n', font=('Microsoft YaHei', 10, 'bold')).grid(row=1, column=0, sticky='nsew', pady=(4, 0))
        self.diagnosis_text = tk.Text(editor_frame, wrap='word', font=('SimSun', 11), undo=True, height=8, name='diagnosis_text')
        self.diagnosis_text.grid(row=1, column=1, sticky='nsew', pady=(4, 0))

        footer = tk.Frame(self.root, bg='#c9c4d6', height=36)
        footer.pack(fill='x', side='bottom', padx=8, pady=(0, 8))
        footer.pack_propagate(False)
        tk.Label(footer, text='状态：', bg='#c9c4d6', fg='#374151', font=('Microsoft YaHei', 10, 'bold')).pack(side='left', padx=(12, 4))
        tk.Label(footer, textvariable=self.saved_message, bg='#c9c4d6', fg='#166534', font=('Microsoft YaHei', 10)).pack(side='left')
        self.confirm_badge = tk.Label(footer, text='未确认', bg='#fef3c7', fg='#92400e', font=('Microsoft YaHei', 10, 'bold'), padx=10, pady=2)
        self.confirm_badge.pack(side='right', padx=12)

    def handle_confirm(self):
        self.confirmed = True
        self.saved_message.set('已确认')
        self.confirm_badge.config(text='已确认', bg='#dcfce7', fg='#166534')
        self.confirm_button.config(text='已确认', bg='#16a34a', activebackground='#15803d')

    def handle_cancel(self):
        self.finding_text.delete('1.0', 'end')
        self.diagnosis_text.delete('1.0', 'end')
        self.confirmed = False
        self.confirm_badge.config(text='未确认', bg='#fef3c7', fg='#92400e')
        self.confirm_button.config(text='确认保存', bg='#2563eb', activebackground='#1d4ed8')
        self.saved_message.set('已取消并清空内容。')

    def run(self):
        self.root.mainloop()


if __name__ == '__main__':
    NativeHospitalMockApp().run()
