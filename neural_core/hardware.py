from __future__ import annotations

import json
import os
import platform
from pathlib import Path
from dataclasses import asdict, dataclass


@dataclass(frozen=True, slots=True)
class HardwareProfile:
    logical_cpus: int
    total_memory_mb: int | None
    available_memory_mb: int | None
    training_threads: int
    batch_size: int
    context_length: int
    d_model: int
    layers: int
    heads: int

    @property
    def memory_detected(self) -> bool:
        return self.total_memory_mb is not None

    def to_dict(self) -> dict[str, int | bool | None]:
        result = asdict(self)
        result["memory_detected"] = self.memory_detected
        return result


def _windows_memory_mb() -> tuple[int, int] | None:
    if os.name != "nt":
        return None

    import ctypes
    from ctypes import wintypes

    class MemoryStatusEx(ctypes.Structure):
        _fields_ = [
            ("dwLength", wintypes.DWORD),
            ("dwMemoryLoad", wintypes.DWORD),
            ("ullTotalPhys", ctypes.c_ulonglong),
            ("ullAvailPhys", ctypes.c_ulonglong),
            ("ullTotalPageFile", ctypes.c_ulonglong),
            ("ullAvailPageFile", ctypes.c_ulonglong),
            ("ullTotalVirtual", ctypes.c_ulonglong),
            ("ullAvailVirtual", ctypes.c_ulonglong),
            ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
        ]

    status = MemoryStatusEx()
    status.dwLength = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        return None
    return (
        status.ullTotalPhys // (1024 * 1024),
        status.ullAvailPhys // (1024 * 1024),
    )


def _linux_memory_mb() -> tuple[int, int] | None:
    meminfo = "/proc/meminfo"
    meminfo_path = Path(meminfo)
    if not meminfo_path.is_file():
        return None

    values: dict[str, int] = {}
    with meminfo_path.open(encoding="ascii") as file:
        for line in file:
            key, separator, value = line.partition(":")
            if separator and key in {"MemTotal", "MemAvailable"}:
                parts = value.split()
                if parts and parts[0].isdigit():
                    values[key] = int(parts[0]) // 1024

    if "MemTotal" not in values or "MemAvailable" not in values:
        return None
    return values["MemTotal"], values["MemAvailable"]


def detect_memory_mb() -> tuple[int, int] | None:
    system = platform.system()
    if system == "Windows":
        return _windows_memory_mb()
    if system == "Linux":
        return _linux_memory_mb()
    return None


def build_hardware_profile(
    *,
    logical_cpus: int | None = None,
    memory_mb: tuple[int, int] | None = None,
) -> HardwareProfile:
    cpu_count = logical_cpus if logical_cpus is not None else (os.cpu_count() or 2)
    if cpu_count < 1:
        raise ValueError("logical_cpus must be positive")

    detected_memory = memory_mb if memory_mb is not None else detect_memory_mb()
    total_memory, available_memory = detected_memory or (None, None)

    # Keep at least one logical CPU free for the operating system and UI.
    training_threads = max(1, min(4, cpu_count - 1))
    batch_size = 1
    context_length = 256
    d_model = 128
    layers = 4
    heads = 4

    if total_memory is not None:
        if total_memory < 8 * 1024:
            context_length, d_model, layers = 128, 96, 3
        elif total_memory < 12 * 1024:
            context_length, d_model, layers = 192, 96, 3

    if available_memory is not None and available_memory < 2 * 1024:
        context_length, d_model, layers = 128, 96, 2

    return HardwareProfile(
        logical_cpus=cpu_count,
        total_memory_mb=total_memory,
        available_memory_mb=available_memory,
        training_threads=training_threads,
        batch_size=batch_size,
        context_length=context_length,
        d_model=d_model,
        layers=layers,
        heads=heads if d_model % heads == 0 else 3,
    )


def main() -> int:
    profile = build_hardware_profile()
    print(json.dumps(profile.to_dict(), ensure_ascii=False, indent=2))
    if not profile.memory_detected:
        print(
            "Memory detection is unavailable on this platform; "
            "use conservative training settings."
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
