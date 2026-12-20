import { akan } from "@akanjs/devkit/lint";
import { repoLintConfig } from "./infra/lint/repoLintConfig";

export default akan.compose(akan.base, akan.typeAware, repoLintConfig.base, repoLintConfig.typeAware);
