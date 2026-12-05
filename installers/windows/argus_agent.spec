# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules

block_cipher = None

hidden_imports = (
    collect_submodules('argus_agent')
    + collect_submodules('pydantic')
    + collect_submodules('pydantic_core')
    + collect_submodules('urllib3')
    + collect_submodules('charset_normalizer')
    + collect_submodules('idna')
    + [
        'annotated_types',
        'typing_extensions',
        'certifi',
        'win32timezone',
        'win32serviceutil',
        'win32service',
        'win32event',
        'win32api',
        'win32con',
        'winerror',
        'servicemanager',
        'win32pipe',
        'win32file',
        'win32security',
        'ntsecuritycon',
        'pywintypes',
        'psutil',
        'requests',
    ]
)

binaries = collect_dynamic_libs('pydantic_core')
datas = collect_data_files('certifi')

a = Analysis(
    ['../../host_agent/argus_agent/cli.py'],
    pathex=['../../host_agent'],
    binaries=binaries,
    datas=datas,
    hiddenimports=hidden_imports,
    hookspath=[],
    runtime_hooks=[],
    excludes=['tkinter', 'matplotlib', 'numpy', 'scipy', 'sklearn', 'pytest'],
    cipher=block_cipher,
    noarchive=False,
)
pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)
exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.zipfiles,
    a.datas,
    [],
    name='argus-agent',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
)
