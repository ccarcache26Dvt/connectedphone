<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

## Architecture

- Keep phone-derived authentication email identifiers stable across brand changes so existing users retain access.
- Define application colors centrally in semantic CSS tokens so every messaging surface follows the chosen theme.
- Keep chat panes and text tracks shrinkable, fixed controls non-shrinking, and message/media widths bounded to their pane so long content cannot distort narrow layouts.
- Store contact nicknames separately with owner-scoped access; never change a contact's shared profile to apply a personal name.
- Store message replies as same-conversation references, enforced by a composite foreign key; derive quotes from the original message without duplicating plaintext.
- Use the shared attachment URL hook for messages and the gallery so private storage access and local decryption follow the same path.
- Load social feeds with owner-keyed query options in authenticated route loaders; keep media private with short-lived URLs bounded by status expiration so contact access and expiry use the database rules.
- Resolve phone mentions against chat contacts before saving text, and keep validated user references separately so publications show names without exposing phone identifiers.
- Paginate message history below the Data API row cap with deterministic newest-first ordering, then render chronologically; long conversations must retain recent messages, replies and gallery history.
- Keep publication reactions unique per user and comments owner-managed, with access inherited through the publication's RLS and expiration, so interactions never reveal hidden content.
- Read video metadata before uploading and persist its duration with database validation, so both social surfaces enforce their own duration limit.
- Keep profile photos in private storage and descriptions on profiles, using the existing contact-scoped profile access so personal details are not made public.
- Store one reaction per user and message or publication; inherit visibility from the parent row and let users change only their own reaction.
