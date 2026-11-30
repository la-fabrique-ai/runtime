# When something goes wrong

## Troubleshooting

- **A container was half provisioned** (provisioning stopped midway):
  `forge team converge` reports it and leaves it alone. Delete it
  (`incus --project agent-forge delete <container> --force`; the mirror and any
  workspace stay) and run `forge team converge` again.
- **`REMOTE HOST IDENTIFICATION HAS CHANGED`** after recreating a remote VM
  at the same address: a host forge installed keeps its key in forge's own
  file. Remove the old key, then record the new one yourself:
  `ssh-keygen -R 203.0.113.10 -f ~/.config/agent-forge/known_hosts` (the VM's
  address), then `ssh forge-acme true` once in a terminal. Check the
  fingerprint OpenSSH shows against your provider's console and answer yes:
  the alias and the playbook's admin connection read the same file, and
  nothing else records the key. Then `forge install --host forge-acme`. For
  the local VM, `forge install` handles it when it recreates the VM.
- **The host cannot clone** (`Permission denied (publickey)` or
  `Error connecting to agent`): the agent is not forwarded. Check
  `ForwardAgent yes` and `IdentityAgent` in your SSH config, and that you are
  attached: with no client attached, the host has no agent.
- **`forge team up` refuses your hc:** your `hc` is missing, older than
  forge's minimum, of a line after 0.x, or prints a version forge cannot
  read. Do what the message says (update herdr-core from https://herdr.dev,
  or update forge for a newer line), then run it again: the machines are
  added at that second run.
- **`herdr --remote` fails the first time:** run it in a real terminal; it
  asks before installing herdr on the host.
- **A clone stops on `smudge filter lfs failed`** (a repository with Git LFS
  files, without `lfs`): the container was provisioned by an older
  forge, whose git-lfs configuration downloads LFS objects the mirror does not
  hold. Fix it once on
  the host with
  `incus --project agent-forge exec <container> -- su - aiuser -c 'git lfs install --skip-repo --skip-smudge'`,
  or recreate the container (the workspace is kept).
- **A repository whose default branch is not `main`:** give it as the base of
  the ticket's repository (`repositories: web:develop`): a ticket's first
  sub-task starts from `origin/<base>`.
- **`forge setup` warns that forge runs directly on this machine:** you ran it
  outside a VM. Use the Lima VM: nothing would stand between an escaped agent
  and your machine.
