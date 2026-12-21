# Security

Please do not report security problems in public issues. Use GitHub's private reporting
instead: the **Report a vulnerability** button on the **Security** tab of this repository.

Problems in agented-lite itself are in scope: the bot, the setup scripts and the Docker image.
Problems in Claude Code go to Anthropic; see the
[security policy of Claude Code](https://github.com/anthropics/claude-code/security/policy).

agented-lite runs Claude Code with permission prompts turned off, inside its container. That is
by design and explained in the README; it is not a vulnerability by itself.
