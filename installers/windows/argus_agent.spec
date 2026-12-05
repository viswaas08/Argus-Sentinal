# -*- mode: python ; coding: utf-8 -*-
block_cipher = None

a = Analysis(
    ['../../host_agent/argus_agent/core/lifecycle.py'],
    pathex=['../../host_agent'],
    binaries=[],
    datas=[],
    hiddenimports=[
        'win32timezone',
        'argus_agent.windows.win_service_host',
        'argus_agent.windows.win_services',
    ],
    hookspath=[],
    runtime_hooks=[],
    excludes=[],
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
    upx=True,
    console=True,
)
