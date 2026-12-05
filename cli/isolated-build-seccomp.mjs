// Stock Perl in the pinned image installs a second Linux seccomp filter, then execs
// the timer. Every process in the build PID namespace inherits both this filter and
// Docker's built-in profile. This filter only narrows ABI and socket-family access.
export const socketFilter = String.raw`
use strict;
use warnings;
use Config;
my %abi = (
 'aarch64' => [0xc00000b7, 167, 198, 199],
 'x86_64'  => [0xc000003e, 157, 41, 53],
);
my ($machine) = split /-/, $Config{archname};
exit 49 unless $Config{ptrsize} == 8 && exists $abi{$machine};
my ($arch, $prctl, $socket, $socketpair) = @{$abi{$machine}};
# Linux UAPI sock_filter: opcode, jump-if-true, jump-if-false, operand.
sub load_word { return pack('SCCL', 0x20, 0, 0, $_[0]); }
sub equal     { return pack('SCCL', 0x15, $_[1], 0, $_[0]); }
sub ret       { return pack('SCCL', 0x06, 0, 0, $_[0]); }
my $allow = 0x7fff0000;
my $kill = 0x80000000;
my $deny = 0x00050001; # SECCOMP_RET_ERRNO | EPERM
my @rules = (
 load_word(4), equal($arch, 1), ret($kill),       # native audit architecture
 load_word(0),                                   # syscall number
 pack('SCCL', 0x45, 0, 1, 0x40000000), ret($kill), # disallow the x32 ABI
 equal($socket, 2), equal($socketpair, 1), ret($allow),
 load_word(16),                                  # low word of domain argument
 equal(1, 3), equal(2, 2), equal(10, 1),          # UNIX, IPv4, IPv6
 ret($deny), ret($allow)
);
my $code = join('', @rules);
my $program = pack('Sx6P', scalar @rules, $code);
exit 49 unless syscall($prctl, 22, 2, $program, 0, 0) == 0; # PR_SET_SECCOMP, FILTER
exec { $ARGV[0] } @ARGV or exit 49;
`;
