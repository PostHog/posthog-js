---
'@posthog/browser': minor
---

Send `$feature_flag_called` when session replay evaluates its linked flag or a trigger group flag, so the flag's Usage tab counts replay reads. This can count users as exposed to an experiment on that flag.
