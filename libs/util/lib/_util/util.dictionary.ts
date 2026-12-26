import { serviceDictionary } from "akanjs/dictionary";

export const dictionary = serviceDictionary(["en", "ko"])
  .translate({
    home: ["Home", "홈"],
    menu: ["Menu", "메뉴"],
    info: ["Info", "정보"],
    selectAll: ["Select All", "모두 선택"],
    clearAll: ["Clear All", "모두 해제"],
    back: ["Back", "뒤로가기"],
    next: ["Next", "다음"],
    longitude: ["Longitude", "경도"],
    latitude: ["Latitude", "위도"],
    set: ["Set", "설정"],
    print: ["Print", "인쇄"],
    openInNewTab: ["Open in new tab", "새 탭에서 열기"],
    openInNewWindow: ["Open in new window", "새 창에서 열기"],
    copyLink: ["Copy link", "링크 복사"],
    linkCopied: ["Link copied. Share it wherever you want!", "링크 복사 완료! 원하는 곳에 공유해보세요!"],
    uploadImageClick: ["Choose image", "이미지 선택"],
    uploadImageDrop: ["or drop one here", "끌어다 놓아도 됩니다"],
    uploadImageChange: ["Change", "변경"],
    uploadImageHint: [
      "PNG, JPG, GIF or WebP. You can drop one here too.",
      "PNG, JPG, GIF, WebP. 끌어다 놓아도 됩니다.",
    ],
    uploadFileClick: ["Choose file", "파일 선택"],
    uploadFileDrop: ["or drop one here", "끌어다 놓아도 됩니다"],
    uploadFilesClick: ["Choose files", "파일 선택"],
    uploadFilesDrop: ["or drop them here", "끌어다 놓아도 됩니다"],
    uploadTypeNotAllowed: ["This file type is not allowed", "허용되지 않는 파일 형식입니다."],
    photoPickFailed: [
      "The photo could not be brought in. Please try again.",
      "사진을 가져오지 못했습니다. 다시 시도해 주세요.",
    ],
    uploadFileName: ["File Name", "파일 이름"],
    uploadFileSize: ["Size", "크기"],
    uploadFileStatus: ["Status", "상태"],
    uploadStatusActive: ["Uploaded", "업로드 완료"],
    uploadStatusUploading: ["Uploading", "업로드 중"],
    uploadStatusFailed: ["Failed", "실패"],
    uploadFailed: ["Upload failed. Choose it again.", "업로드하지 못했습니다. 다시 선택해 주세요."],
    downloadCroppedImage: ["Download Cropped Image", "자른 이미지 다운로드"],
    signature: ["Signature", "서명"],
    signatureDraw: ["Draw", "그리기"],
    signatureUpload: ["Upload", "업로드"],
    signatureClear: ["Clear", "지우기"],
    signatureImageUnreadable: ["This image could not be read", "이미지를 읽을 수 없습니다."],
    mailLinkHint: [
      "If the button does not open, paste this address into your browser.",
      "버튼이 열리지 않으면 아래 주소를 브라우저에 붙여 넣으세요.",
    ],
    codeMailSubject: ["[{brand}] Your verification code {code}", "[{brand}] 인증번호 {code}"],
    codeMailTitle: ["Your verification code", "이메일 인증번호"],
    codeMailBody: [
      "Use this code to confirm this email address on {brand}.",
      "{brand}에서 이 이메일 주소를 확인하기 위한 인증번호입니다. 인증번호를 묻는 화면에 아래 숫자를 입력하세요.",
    ],
    codeMailExpiry: [
      "The code expires in 10 minutes. Do not share it with anyone.",
      "인증번호는 10분 뒤 만료됩니다. 누구에게도 알려 주지 마세요.",
    ],
    codeMailIgnore: [
      "If you did not ask for it, ignore this mail. Nothing changes on any account.",
      "직접 요청하지 않았다면 이 메일을 무시하셔도 됩니다. 어떤 계정에도 변화가 생기지 않습니다.",
    ],
    codeMailFooter: [
      "{brand} sent this mail because this address was entered there.",
      "{brand}에 이 이메일 주소가 입력되어 자동으로 보낸 메일입니다.",
    ],
    resetMailSubject: ["[{brand}] Your temporary password", "[{brand}] 임시 비밀번호 안내"],
    resetMailTitle: ["Your temporary password", "임시 비밀번호"],
    resetMailBody: [
      "A password reset was asked for your {brand} account. Sign in once with the password below.",
      "{brand} 계정의 비밀번호 재설정 요청이 있어 임시 비밀번호를 보냅니다. 아래 비밀번호로 한 번 로그인할 수 있습니다.",
    ],
    resetMailAccount: ["Account", "계정"],
    resetMailButton: ["Sign in to {brand}", "{brand} 로그인"],
    resetMailExpiry: [
      "The password works once and expires in 30 minutes. Change your password right after you sign in.",
      "임시 비밀번호는 한 번만 쓸 수 있고 30분 뒤 만료됩니다. 로그인한 뒤 바로 비밀번호를 바꿔 주세요.",
    ],
    resetMailIgnore: [
      "If you did not ask for it, ignore this mail. Your current password keeps working.",
      "직접 요청하지 않았다면 이 메일을 무시하셔도 됩니다. 지금 쓰는 비밀번호는 그대로 쓸 수 있습니다.",
    ],
    resetMailFooter: [
      "{brand} sent this mail because a password reset was asked for this address.",
      "{brand}에서 이 주소로 비밀번호 재설정을 요청해 자동으로 보낸 메일입니다.",
    ],
  })
  .error({
    jwtSecretRequired: [
      "JWT_SECRET is not configured. Outside local a derived secret can be forged by anyone who knows the app, environment and repo names; set JWT_SECRET or security.jwtSecret",
      "JWT_SECRET 이 설정되지 않았다. local 밖에서 파생 시크릿은 앱·환경·레포 이름을 아는 누구나 위조할 수 있다. JWT_SECRET 또는 security.jwtSecret 을 설정한다.",
    ],
    discordWebhookFailed: [
      "The Discord webhook failed with status {status}",
      "상태 {status}로 Discord 웹훅 전송에 실패했습니다.",
    ],
    invalidDataUri: ["The data URI is malformed", "data URI 형식이 잘못되었습니다."],
    invalidRecipient: ["{address} is not a single e-mail address", "{address}은(는) 하나의 이메일 주소가 아닙니다."],
    recipientTooLong: [
      "An e-mail address holds at most 64 characters before the @ and 254 in all",
      "이메일 주소는 @ 앞 64자, 전체 254자까지 쓸 수 있습니다.",
    ],
    textNotSent: [
      "The text message could not be sent. Try again later",
      "문자를 보내지 못했습니다. 잠시 후 다시 시도하면 됩니다.",
    ],
    textUnanswered: [
      "The text service did not answer, so the text may or may not be on its way. If none arrives, ask for a new one",
      "문자 서비스가 응답하지 않아 문자가 발송되었는지 알 수 없습니다. 문자가 오지 않으면 새로 요청하면 됩니다.",
    ],
    receiptInvalid: ["The store does not confirm this purchase", "스토어에서 확인되지 않는 구매입니다."],
    notificationInvalid: ["This is not a notification of a store", "스토어가 보낸 알림이 아닙니다."],
    receiptHoldsSeveral: [
      "This purchase holds several products at once and cannot be opened here. Google Play pays it back after three days",
      "여러 상품을 한 번에 산 구매라 여기서는 열 수 없습니다. 사흘 뒤 Google Play가 환불합니다.",
    ],
    storeUnreachable: [
      "The store does not answer right now. The purchase is not lost and is checked again when the app next opens",
      "지금 스토어가 응답하지 않습니다. 구매는 사라지지 않으며, 앱을 다시 열 때 다시 확인합니다.",
    ],
    receiptStoreUnsupported: [
      "This server cannot check a purchase of the store {store}",
      "이 서버는 {store} 스토어의 구매를 확인할 수 없습니다.",
    ],
    tooManyRecipients: ["A mail goes to at most {max} addresses", "메일은 {max}곳까지 보낼 수 있습니다."],
    untrustedUrlRejected: ["This URL cannot be fetched: {reason}", "이 주소는 가져올 수 없습니다: {reason}"],
    untrustedFetchFailed: ["The download failed with status {status}", "상태 {status}로 다운로드에 실패했습니다."],
    untrustedFetchTimedOut: ["The download timed out", "다운로드 시간이 초과되었습니다."],
    responseTooLarge: ["The response is larger than {maxBytes} bytes", "응답이 {maxBytes}바이트를 넘습니다."],
    streamAborted: ["Stream aborted: {localPath}", "전송이 취소되었습니다: {localPath}"],
    streamStalled: [
      "Stream stalled for {seconds}s: {localPath}",
      "{seconds}초 동안 응답이 없어 전송을 중단했습니다: {localPath}",
    ],
    storageUnanswered: [
      "File storage did not answer within {seconds, plural, one {# second} other {# seconds}}",
      "파일 저장소가 {seconds}초 안에 응답하지 않았습니다.",
    ],
    storageRequestFailed: ["File storage refused the request: {reason}", "파일 저장소가 요청을 거절했습니다: {reason}"],
    privateCopyToPublic: [
      "A private file cannot be copied to a public path",
      "비공개 파일은 공개 경로로 복사할 수 없습니다.",
    ],
    filenameRequired: [
      "Filename is required for local path: {localPath}",
      "로컬 경로 {localPath}에 파일 이름이 필요합니다",
    ],
    githubApiFailed: ["GitHub request failed: {reason}", "GitHub 요청에 실패했습니다: {reason}"],
    githubInvalidName: [
      "{name} is not a valid GitHub account, repository or installation name",
      "{name}은(는) 올바른 GitHub 계정, 저장소 또는 설치 이름이 아닙니다.",
    ],
    githubAccessTokenExchangeFailed: [
      "Failed to sign in with GitHub: {reason}",
      "GitHub 로그인에 실패했습니다: {reason}",
    ],
    githubRepositoryCreateFailed: ["Failed to create repository: {reason}", "저장소를 생성하지 못했습니다: {reason}"],
    githubRepositoryCreateForbidden: [
      "The GitHub App cannot create repositories ({reason}). Grant it the Repository Administration write permission and reconnect GitHub, or use a token that can create private repositories.",
      "GitHub 앱에 저장소 생성 권한이 없습니다({reason}). Repository Administration 쓰기 권한을 준 뒤 GitHub를 다시 연결하거나, 비공개 저장소를 만들 수 있는 토큰을 사용해야 합니다.",
    ],
    githubOrganizationRepositoriesListFailed: [
      "Failed to list organization repositories: {reason}",
      "조직 저장소 목록을 불러오지 못했습니다: {reason}",
    ],
    githubInstallationAccessTokenCreateFailed: [
      "Failed to create installation access token: {reason}",
      "설치 액세스 토큰을 생성하지 못했습니다: {reason}",
    ],
    githubInstallationAccessTokenRevokeFailed: [
      "Failed to revoke installation access token: {reason}",
      "설치 액세스 토큰을 폐기하지 못했습니다: {reason}",
    ],
    githubInstallationRepositoriesListFailed: [
      "Failed to list installation repositories: {reason}",
      "설치 저장소 목록을 불러오지 못했습니다: {reason}",
    ],
    githubUserInstallationsListFailed: [
      "Failed to list user installations: {reason}",
      "사용자 설치 목록을 불러오지 못했습니다: {reason}",
    ],
    githubRepositoryAppsListFailed: [
      "Failed to list repository apps: {reason}",
      "저장소 앱 목록을 불러오지 못했습니다: {reason}",
    ],
    githubWebhookListFailed: [
      "Failed to list repository webhooks: {reason}",
      "저장소 웹훅 목록을 불러오지 못했습니다: {reason}",
    ],
    githubWebhookRegisterFailed: [
      "Failed to register the repository webhook: {reason}",
      "저장소 웹훅을 등록하지 못했습니다: {reason}",
    ],
    githubWebhookUpdateFailed: [
      "Failed to update the repository webhook: {reason}",
      "저장소 웹훅을 갱신하지 못했습니다: {reason}",
    ],
    githubCommitStatusCreateFailed: [
      "Failed to post the commit status: {reason}",
      "커밋 상태를 올리지 못했습니다. 원인은 {reason}입니다.",
    ],
    githubInvalidCommitSha: ["{sha} is not a full commit SHA", "{sha}은(는) 전체 커밋 SHA가 아닙니다."],
    githubWriteInPreview: [
      "{request}: a pull request preview does not write to GitHub.",
      "{request}: 풀 리퀘스트 미리보기는 GitHub에 쓰지 않습니다.",
    ],
    githubPrivateKeyNotConfigured: [
      "GitHub App private key is not configured",
      "GitHub 앱 개인 키가 설정되지 않았습니다",
    ],
    invalidBaseUrlForDelete: [
      "Invalid base URL, unable to delete data",
      "잘못된 기본 URL로 데이터를 삭제할 수 없습니다",
    ],
    cloudFrontNotInitialized: ["CloudFront is not initialized", "CloudFront가 초기화되지 않았습니다"],
    adaptorNotConfigured: [
      "{adaptor} is not configured: set `{option}` in the server env",
      "{adaptor} 설정이 없습니다. 서버 env 에 `{option}` 을 지정해야 합니다",
    ],
    serviceAccountKeyUnreadable: [
      "The private key of the service account {account} cannot be read",
      "서비스 계정 {account} 의 비공개 키를 읽을 수 없습니다",
    ],
    serviceAccountIncomplete: [
      "The service account in the server env has no `{field}`",
      "서버 env 의 서비스 계정에 `{field}` 가 없습니다",
    ],
    invalidServiceType: ["Invalid service type", "잘못된 서비스 유형입니다"],
    slideProviderRequiresSlide: [
      "SlideProvider requires at least one Slide component",
      "SlideProvider에는 최소 하나의 Slide 컴포넌트가 필요합니다",
    ],
  });
