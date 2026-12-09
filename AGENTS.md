# Workspace Rules

## Mandatory UI Visual Verification Before Push / Deploy
Before pushing or deploying **any** UI change (Hub, Website, or any frontend):
1. Visually inspect rendered screenshots of every changed view using a real browser before deploying and pushing.
2. Verify across multiple viewport widths (desktop and mobile) so no text breaks mid-word, overflows, clips, or gets crushed into narrow columns.
3. Verify across relevant roles, permissions, and data conditions that change layout — including exec vs. regular member views, long titles/names/teams, empty vs. populated states, and interactive dialogs/forms.
4. Check for repeated information, cluttered controls, or unapproved filler text (see `SPECS.md`).
