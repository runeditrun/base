"""Hold both children waitable until the JS probe has inspected their group."""
import ctypes
import os
import signal
import sys

leader = os.fork()
if leader == 0:
    os.setpgid(0, 0)
    ctypes.CDLL(None).prctl(15, b"rer ) child", 0, 0, 0)
    while True:
        signal.pause()

# Establish the group before the second child joins it.
os.setpgid(leader, leader)
read_end, write_end = os.pipe()
worker = os.fork()
if worker == 0:
    os.setpgid(0, leader)
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    os.write(write_end, b"1")
    while True:
        signal.pause()

os.close(write_end)
try:
    if os.read(read_end, 1) != b"1":
        raise RuntimeError("worker exited before joining the group")
    print(leader, worker, flush=True)
    sys.stdin.read()
finally:
    for pid in (worker, leader):
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
