"""Collect orphaned lifecycle processes without interfering with Node's waits."""
import ctypes
import os
import signal
import sys

PR_SET_CHILD_SUBREAPER = 36
libc = ctypes.CDLL(None, use_errno=True)
if libc.prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) != 0:
    error = ctypes.get_errno()
    raise OSError(error, os.strerror(error))

signals = {signal.SIGHUP, signal.SIGINT, signal.SIGTERM}
original_mask = signal.pthread_sigmask(signal.SIG_BLOCK, signals)
child = os.fork()
if child == 0:
    signal.pthread_sigmask(signal.SIG_SETMASK, original_mask)
    os.environ["RER_LINUX_SUBREAPER"] = str(os.getppid())
    os.execv(sys.argv[1], sys.argv[1:])

def forward(number, _frame):
    try:
        os.kill(child, number)
    except ProcessLookupError:
        pass

for number in signals:
    signal.signal(number, forward)
signal.pthread_sigmask(signal.SIG_SETMASK, original_mask)
while True:
    pid, status = os.wait()
    if pid == child:
        break
# Drain exits that raced the dispatcher's exit. A deliberately detached live
# process must not hold open the verification command.
while True:
    try:
        if os.waitpid(-1, os.WNOHANG)[0] == 0:
            break
    except ChildProcessError:
        break
sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status))
