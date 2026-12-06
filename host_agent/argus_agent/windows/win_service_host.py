from __future__ import annotations

import logging

logger = logging.getLogger("argus_agent.windows.service")

try:
    import servicemanager
    import win32event
    import win32service
    import win32serviceutil

    HAS_PYWIN32 = True
except ImportError:
    HAS_PYWIN32 = False


if HAS_PYWIN32:

    class ArgusWindowsService(win32serviceutil.ServiceFramework):  # type: ignore[misc]
        _svc_name_ = "ArgusHostAgent"
        _svc_display_name_ = "Argus Sentinel Host Agent"
        _svc_description_ = (
            "Least-privilege Argus Sentinel infrastructure monitoring and authorized recovery agent."
        )

        def __init__(self, args: list) -> None:
            win32serviceutil.ServiceFramework.__init__(self, args)
            self.hWaitStop = win32event.CreateEvent(None, 0, 0, None)
            self.running = True

        def SvcStop(self) -> None:
            self.ReportServiceStatus(win32service.SERVICE_STOP_PENDING)
            self.running = False
            win32event.SetEvent(self.hWaitStop)

        def SvcDoRun(self) -> None:
            servicemanager.LogMsg(
                servicemanager.EVENTLOG_INFORMATION_TYPE,
                servicemanager.PYS_SERVICE_STARTED,
                (self._svc_name_, ""),
            )
            from argus_agent.core.lifecycle import run_agent_loop

            run_agent_loop(stop_check=lambda: not self.running)
