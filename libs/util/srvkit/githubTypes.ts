import type { PushEvent } from "@octokit/webhooks-types";
import type { Dayjs } from "akanjs/base";

export type GithubPushEvent = PushEvent;

export interface GithubRepoRef {
  owner: string;
  repo: string;
  accessToken: string;
}

export interface GithubRepositoryDto {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  description: string;
  created_at: string;
}

export interface GithubContentDto {
  name: string;
  type: "file" | "dir" | "symlink" | "submodule";
  /** Present only for `type: "file"`, and only under the contents API's size limit. */
  content?: string;
  encoding?: string;
}
export interface GithubCompareDto {
  /** `ahead` when base is an ancestor of head, the only status whose files are the whole difference between them. */
  status?: "ahead" | "behind" | "diverged" | "identical";
  files?: { filename: string; previous_filename?: string }[];
}
export interface GithubWebhookDto {
  id: number;
  active?: boolean;
  //? `*` stands for every event.
  events?: string[];
  config?: { url?: string };
}

export type GithubCommitState = "pending" | "success" | "failure" | "error";

export interface GithubCommitStatus {
  sha: string;
  state: GithubCommitState;
  //? A commit keeps one status per context, the latest one posted.
  context: string;
  description: string;
  targetUrl?: string;
}
export interface GithubRepository {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  htmlUrl: string;
  description: string;
  createdAt: string;
}

export interface GithubAccessTokenDto {
  access_token: string;
  //? Absent when the app does not expire user tokens.
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}
export interface GithubOAuthErrorDto {
  error?: string;
  error_description?: string;
}
export interface GithubAccessToken {
  accessToken: string;
  expiresAt: Dayjs;
  refreshToken?: string;
}

export interface GithubInstallationAccessTokenDto {
  token?: string;
  expires_at?: string;
}

export interface GithubInstallationRepositoriesDto {
  repositories?: GithubRepositoryDto[];
}

export interface GithubInstallationDto {
  id: number;
  account?: {
    login?: string;
  };
}

export interface GithubUserInstallationsDto {
  installations?: GithubInstallationDto[];
}

export interface GithubInstallationAccessToken {
  accessToken: string;
  expiresAt: Dayjs;
}

export interface GithubInstallation {
  id: string;
  accountLogin: string;
}

export interface GithubRepositoryInstallation extends GithubInstallation {
  accountId: string;
  accountType: string;
  //? What the installation's owner accepted, which trails what the App requests until that owner approves the update.
  permissions: { [permission: string]: string };
  suspended: boolean;
}

export interface GithubCollaboratorPermission {
  //? GitHub folds `maintain` into `write` and `triage` into `read`.
  permission: string;
  userId: string;
}

export interface GithubAppBot {
  login: string;
  id: string;
}

export interface GithubInfoDto {
  id: number;
  login: string;
  node_id: string;
  type: string;
  name: string;
  site_admin: boolean;
  installation_id: string;
  company: string;
  blog: string;
  location: string;
  email: string;
}

export interface GithubInfo {
  id: string;
  login: string;
  nodeId: string;
  type: string;
  name: string;
  siteAdmin: boolean;
  installationId: string;
  company: string;
  blog: string;
  location: string;
  email: string;
}

export interface GithubApiError {
  message?: string;
  errors?: { resource?: string; field?: string; code?: string; message?: string }[];
  documentation_url?: string;
}

export interface GithubOptions {
  id: string;
  name: string;
  clientId: string;
  clientSecret: string;
  privateKey?: string;
  webhookSecret: string;
}
export interface GithubTreeDto {
  truncated?: boolean;
  tree?: { path: string; type: "blob" | "tree" | "commit"; size?: number }[];
}
export interface GithubTree {
  //? GitHub cuts a recursive tree past 100,000 entries or 7 MB and says so only with this flag.
  isTruncated: boolean;
  entries: { path: string; type: "file" | "dir" | "submodule"; size?: number }[];
}
export interface GithubBranchDto {
  name: string;
  commit: { sha: string };
  protected?: boolean;
}
export interface GithubCommitDto {
  sha: string;
  commit: { message: string; author?: { name?: string; date?: string } | null };
  author?: { login?: string } | null;
  files?: GithubFileDiffDto[];
}
export interface GithubFileDiffDto {
  filename: string;
  previous_filename?: string;
  status: string;
  additions?: number;
  deletions?: number;
  //? Absent for a binary file and for a diff GitHub finds too large to inline.
  patch?: string;
}
export interface GithubCompareDiffDto {
  status?: "ahead" | "behind" | "diverged" | "identical";
  total_commits?: number;
  commits?: GithubCommitDto[];
  files?: GithubFileDiffDto[];
}
export interface GithubCommitSummary {
  sha: string;
  message: string;
  author: string;
  at: string | null;
}
export interface GithubFileDiff {
  path: string;
  previousPath?: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}
export interface GithubDiff {
  status: string;
  commits: GithubCommitSummary[];
  files: GithubFileDiff[];
  //? The compare API lists at most 300 files and 250 commits, saying nothing when it stops there.
  isCut: boolean;
}
