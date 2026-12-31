import { AgentContext } from "akanjs/store/agent";
import { AgentClientTools as LentTools, AgenticSurface, type SurfaceView, type ToolRunnerHost } from "use-agentic";

/**
 * A screen's tools lent to an agent loop that runs on the server: `list()` is what that loop takes as its client
 * tools, and `run(call)` answers a call it parked, as the in-page chat would: a `confirm` asks through `host.approve`,
 * and is refused without one.
 */
export class AgentClientTools extends LentTools {
  constructor(surface: SurfaceView = AgenticSurface.shared, host: ToolRunnerHost = {}) {
    super(AgentContext.reported(surface), host);
  }
}
