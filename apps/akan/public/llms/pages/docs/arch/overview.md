# Architecture Overview

- Source: /docs/arch/overview
- Mirror: /llms/pages/docs/arch/overview.md
- Section: docs
- Category: Architecture
- Priority: P0

## Headings

- Architecture Overview (#architecture-overview)
- One App, Many Surfaces (#many-surfaces)
- The Main Runtime Conversation (#runtime-conversation)
- Architecture Areas (#architecture-areas)

## Content

Architecture Overview

Why does one product need a frontend repository, a backend repository, a native project and an infra chart before a customer can order? Akan starts from the behavior: a customer acts on a screen, business rules decide what happens, data changes, other clients may be notified, and the same app ships to web, native, cloud or edge.

This page is the map, not the territory. Each area below owns a different kind of decision, and the product stays legible as long as those decisions stay where they belong. Three rules hold across all of them:

Behavior First

Write business behavior first, then let generated helpers reduce API and state glue.

One Service, Many Clients

One business service layer serves every client surface: SSR web, CSR web, admin, partner, and mobile.

Deploy Later

Choose the deployment shape after the product needs it: local first, then cloud, edge, or hybrid.

One App, Many Surfaces

Akan is designed for products that rarely have only one screen. A store customer page, an admin console, a partner client, a mobile app, and an edge device workflow present different interfaces while sharing the same rules and the same data.

Surface map

A store page, an admin console, a partner client, a mobile app and an edge device all reach one shared business service — signal, service and document — through fetch, st, Model and usePage.

The point is not to force every client to look the same. The point is to let different clients reuse the same business truth while presenting the right workflow for each audience.

The Main Runtime Conversation

Almost every Akan feature is one conversation between the interface and the business service. The interface shows useful content and captures intent; the business service receives a safe request, decides the rule, changes data, and may trigger background or realtime follow-up work.

One request, end to end

User

Screen

Page and client

components

reads the SSR first view,

then types, clicks, filters

intent

valid work only

endpoint · slice · internal — guards and boundaries run here

load and write

rules · external APIs · DI · background · realtime

documents

schema · query · sort · methods · statics

result

typed response

st state

re-render

SSR shows the first view early; client components take over typing, clicking, filtering and local state. st holds the client state a response lands in, Model namespaces keep model usage typed, and usePage resolves i18n on both sides. Where it runs, one process, cloud cluster, edge node or native package, is a runtime and infra decision, not a code change.

Architecture Areas

The detailed architecture pages explain each area more deeply. This overview keeps the map small: each area owns a different kind of decision, and the product becomes clear when those decisions stay in the right place.

UI Architecture

Design the first screen and decide what runs on the client.

UI Composition

Build a list, a detail view, or a create and edit form.

Business Service

Write server rules, APIs, queues, cron, and realtime work.

Runtime And Infra

Choose local, cloud, edge, database, and deployment shape.

Native App Architecture

Package the CSR client as an iOS, Android or desktop app.

CSS And Styling

Set theme tokens, fonts, and consistent component style.

UI Recipe Layer

Stop re-implementing the same card or button look.

In-Page Agent

Let an AI agent read and drive a screen.

You do not need to read every architecture page before building. Start from the decision you are facing, then move to the page that owns that decision.

## Code Examples

No code snippets were extracted from this page.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.

