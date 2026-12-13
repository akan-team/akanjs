<!-- akan:generated -->

# Model.Zone.tsx Guideline

## Purpose
Generate page sections that compose loaders, lists, views, templates, utilities, and section-level UI state.

## Ownership
- Zone owns page-level composition around one model.
- It coordinates Load wrappers, Unit/View display, Util controls, and section layout.
- It may hold local UI state that is only meaningful for the section.

## Current Akan Patterns
- Use store selectors and actions to connect data to the section.
- Split display into Unit/View and controls into Util before Zone grows too large.
- Name zones after page sections or user tasks.

## Codegen Rules
- Do not put low-level input groups here when Template owns them.
- Do not duplicate Unit or View display code.
- Do not implement service workflow logic in Zone.
