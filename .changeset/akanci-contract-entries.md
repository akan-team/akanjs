---
"akanjs": patch
"@akanjs/devkit": patch
---

The two contracts a pipeline runner and a tunnel gateway share with akanjs have a public entry again. `akanjs/server/tunnel` exports the tunnel wire beside `TunnelAgent`: `tunnelWireContract`, `tunnelCloseCode`, `tunnelWsPayload`, `tunnelForwardedHeaders`, `tunnelHopByHopHeaders` and every `Tunnel*Frame`, `TunnelHeaderList`, `TunnelResetCode`, `TunnelStreamKind`, `TunnelCloseCode` and `TunnelWsPayloadKind` type, which a gateway needs to speak to the agent. `@akanjs/devkit/pipeline/plan` exports the pipeline plan contract alone — `PipelinePlanSchema`, `PipelineNames`, `PipelinePattern`, `PipelineValueReader`, the plan types and the value lists — without the compiler, executors or any package, so a server that runs plans imports it without bundling the build tooling. `@akanjs/devkit/pipeline` still exports all of it.
