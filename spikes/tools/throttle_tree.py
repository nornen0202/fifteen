"""지정한 프로세스와 그 자식 전체를 1/N 비율로만 돌게 한다(Windows).

Chrome 개발자 도구의 CPU 제한은 메인 스레드에만 걸려 인코더, 해독, Worker 스레드가 빠진다.
이 도구는 프로세스 전체를 짧게 멈췄다 돌리기를 반복해 모든 스레드를 같은 비율로 늦춘다.
측정기가 직접 띄운 Chrome에만 쓴다. 표준 입력이 닫히면 모두 재개하고 끝난다.

사용: python spikes/tools/throttle_tree.py <pid> <배수>
"""
import ctypes
import ctypes.wintypes as wt
import sys
import threading
import time

RUN_S = 0.002
k32, ntdll, winmm = ctypes.WinDLL("kernel32"), ctypes.WinDLL("ntdll"), ctypes.WinDLL("winmm")
k32.OpenProcess.restype = k32.CreateToolhelp32Snapshot.restype = wt.HANDLE
k32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
k32.CreateToolhelp32Snapshot.argtypes = [wt.DWORD, wt.DWORD]
k32.CloseHandle.argtypes = ntdll.NtSuspendProcess.argtypes = ntdll.NtResumeProcess.argtypes = [wt.HANDLE]


class Entry(ctypes.Structure):
    _fields_ = [("dwSize", wt.DWORD), ("cntUsage", wt.DWORD), ("pid", wt.DWORD), ("heap", ctypes.c_size_t), ("mod", wt.DWORD),
                ("threads", wt.DWORD), ("ppid", wt.DWORD), ("pri", wt.LONG), ("flags", wt.DWORD), ("exe", ctypes.c_char * 260)]


k32.Process32First.argtypes = k32.Process32Next.argtypes = [wt.HANDLE, ctypes.POINTER(Entry)]


def tree(root: int) -> set[int]:
    snap, e, kids = k32.CreateToolhelp32Snapshot(2, 0), Entry(), {}
    e.dwSize = ctypes.sizeof(Entry)
    ok = k32.Process32First(snap, ctypes.byref(e))
    while ok:
        if e.exe.lower() == b"chrome.exe":
            kids.setdefault(e.ppid, []).append(e.pid)
        ok = k32.Process32Next(snap, ctypes.byref(e))
    k32.CloseHandle(snap)
    out, todo = set(), [root]
    while todo:
        p = todo.pop()
        if p not in out:
            out.add(p)
            todo += kids.get(p, [])
    return out


def main() -> None:
    root, factor = int(sys.argv[1]), float(sys.argv[2])
    stop = threading.Event()
    threading.Thread(target=lambda: (sys.stdin.read(), stop.set()), daemon=True).start()
    handles, scan_at, ran, total, n = {}, 0.0, 0.0, 0.0, 0
    # 다른 작업의 부하로 간격이 밀리지 않게 이 도구만 우선순위를 높인다(거의 잠들어 있어 CPU는 쓰지 않는다)
    k32.GetCurrentProcess.restype = k32.GetCurrentThread.restype = wt.HANDLE
    k32.SetPriorityClass(wt.HANDLE(k32.GetCurrentProcess()), 0x80)
    k32.SetThreadPriority(wt.HANDLE(k32.GetCurrentThread()), 15)
    winmm.timeBeginPeriod(1)
    print("ready", flush=True)
    try:
        while not stop.is_set():
            now = time.perf_counter()
            if now >= scan_at:
                for p in tree(root) - handles.keys():
                    h = k32.OpenProcess(0x0800, False, p)
                    if h:
                        handles[p] = h
                scan_at = now + 0.25
            time.sleep(RUN_S)
            t = time.perf_counter()
            for h in handles.values():
                ntdll.NtSuspendProcess(h)
            on = t - now
            try:
                time.sleep(on * (factor - 1))
            finally:
                for h in handles.values():
                    ntdll.NtResumeProcess(h)
            ran, total, n = ran + on, total + time.perf_counter() - now, n + 1
    finally:
        winmm.timeEndPeriod(1)
        print(f"processes={len(handles)} achieved={total / max(ran, 1e-9):.2f}x run_slice={1000 * ran / max(n, 1):.1f}ms", flush=True)


if __name__ == "__main__":
    main()
