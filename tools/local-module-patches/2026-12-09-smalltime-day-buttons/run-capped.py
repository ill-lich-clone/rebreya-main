"""Run one Windows command in a verified 25% CPU hard-cap job (including children).

Usage: python run-capped.py node --test --test-concurrency=1 path/to/test.mjs
Close/interrupt kills only this job's process tree. Output is inherited.
"""
import ctypes as c
from ctypes import wintypes as w
import os
import subprocess
import sys
import _winapi


def main():
    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
    kernel.CreateJobObjectW.restype = w.HANDLE
    kernel.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
    kernel.QueryInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD, c.c_void_p]
    kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    kernel.IsProcessInJob.argtypes = [w.HANDLE, w.HANDLE, c.POINTER(w.BOOL)]
    kernel.ResumeThread.argtypes = [w.HANDLE]
    kernel.ResumeThread.restype = w.DWORD
    kernel.TerminateProcess.argtypes = [w.HANDLE, w.UINT]
    kernel.CloseHandle.argtypes = [w.HANDLE]

    class CpuRate(c.Structure):
        _fields_ = [("ControlFlags", w.DWORD), ("CpuRate", w.DWORD)]

    class BasicLimit(c.Structure):
        _fields_ = [("PerProcessUserTimeLimit", c.c_int64), ("PerJobUserTimeLimit", c.c_int64),
                    ("LimitFlags", w.DWORD), ("MinimumWorkingSetSize", c.c_size_t),
                    ("MaximumWorkingSetSize", c.c_size_t), ("ActiveProcessLimit", w.DWORD),
                    ("Affinity", c.c_size_t), ("PriorityClass", w.DWORD), ("SchedulingClass", w.DWORD)]

    class IoCounters(c.Structure):
        _fields_ = [(name, c.c_uint64) for name in ["ReadOperationCount", "WriteOperationCount", "OtherOperationCount", "ReadTransferCount", "WriteTransferCount", "OtherTransferCount"]]

    class ExtendedLimit(c.Structure):
        _fields_ = [("BasicLimitInformation", BasicLimit), ("IoInfo", IoCounters),
                    ("ProcessMemoryLimit", c.c_size_t), ("JobMemoryLimit", c.c_size_t),
                    ("PeakProcessMemoryUsed", c.c_size_t), ("PeakJobMemoryUsed", c.c_size_t)]

    def checked(result):
        if not result:
            raise c.WinError(c.get_last_error())

    job = kernel.CreateJobObjectW(None, None)
    checked(job)
    process = thread = None
    try:
        limits = ExtendedLimit()
        limits.BasicLimitInformation.LimitFlags = 0x2000  # KILL_ON_JOB_CLOSE
        checked(kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits)))
        cap = CpuRate(0x1 | 0x4, 2500)  # ENABLE | HARD_CAP; 1/100 percent units
        checked(kernel.SetInformationJobObject(job, 15, c.byref(cap), c.sizeof(cap)))
        actual = CpuRate()
        checked(kernel.QueryInformationJobObject(job, 15, c.byref(actual), c.sizeof(actual), None))
        if actual.ControlFlags != 5 or actual.CpuRate != 2500:
            raise RuntimeError("CPU hard cap did not verify; command was not started")
        command = subprocess.list2cmdline(sys.argv[1:])
        if not command:
            raise ValueError("A command is required")
        process, thread, pid, _ = _winapi.CreateProcess(None, command, None, None, True,
                                                     0x4, None, os.getcwd(), subprocess.STARTUPINFO())
        checked(kernel.AssignProcessToJobObject(job, int(process)))
        member = w.BOOL()
        checked(kernel.IsProcessInJob(int(process), job, c.byref(member)))
        if not member.value:
            raise RuntimeError("Process is not in the capped job; command was not resumed")
        print(f"Verified Windows Job Object: HARD_CAP=25%, process {pid}, child processes inherit the job", flush=True)
        if kernel.ResumeThread(int(thread)) == 0xFFFFFFFF:
            raise c.WinError(c.get_last_error())
        while _winapi.WaitForSingleObject(process, 250) == _winapi.WAIT_TIMEOUT:
            pass
        return _winapi.GetExitCodeProcess(process)
    finally:
        if process is not None:
            kernel.TerminateProcess(int(process), 1)  # harmless after normal exit
        kernel.CloseHandle(job)
        if thread is not None:
            _winapi.CloseHandle(thread)
        if process is not None:
            _winapi.CloseHandle(process)


if __name__ == "__main__":
    sys.exit(main())
