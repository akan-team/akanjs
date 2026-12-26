import { modelDictionary } from "akanjs/dictionary";

import type { ProfileStatus, User, UserInsight, UserRole, UserStatus, Verify } from "./user.constant";
import type { UserFilter } from "./user.document";
import type { UserEndpoint, UserSlice } from "./user.signal";

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) =>
    t(["User", "유저"]).desc([
      "User is an public information of the user who uses the service. It can be displayed to other users.",
      "유저는 서비스를 이용하는 사용자의 공개 정보입니다. 다른 사용자에게 표시될 수 있습니다.",
    ]),
  )
  .model<User>((t) => ({
    nickname: t(["Nickname", "닉네임"]).desc([
      "Nickname of the user that is displayed to other users",
      "다른 사용자에게 표시되는 유저의 닉네임",
    ]),
    image: t(["Image", "이미지"]).desc(["Profile image of the user", "유저의 프로필 이미지"]),
    images: t(["Images", "이미지들"]).desc(["Profile images of the user", "유저의 프로필 이미지들"]),
    name: t(["Name", "이름"]).desc(["Name of the user", "유저의 이름"]),
    agreePolicies: t(["Agree Policies", "동의 정책"]).desc(["Agreed policies of the user", "유저의 동의 정책"]),
    discord: t(["Discord", "디스코드"]).desc(["Discord information of the user", "유저의 디스코드 정보"]),
    accountId: t(["Account ID", "아이디"]).desc(["Account ID of the user", "유저의 아이디"]),
    foldedAccountId: t(["Folded Account ID", "접은 아이디"]).desc([
      "Account ID in lowercase without its +tag (and, for Gmail, its dots), shared by every spelling of one mailbox",
      "소문자로 바꾸고 +태그(Gmail은 점도)를 뺀 아이디. 한 메일함의 모든 표기가 같은 값을 가진다",
    ]),
    password: t(["Password", "비밀번호"]).desc(["Password of the user", "유저의 비밀번호"]),
    phone: t(["Phone", "휴대폰 번호"]).desc(["Phone number of the user", "유저의 휴대폰 번호"]),
    notiInfo: t(["Noti Info", "알림 정보"]).desc(["Notification information of the user", "유저의 알림 정보"]),
    imageNum: t(["Image Number", "이미지 수"]).desc(["Number of images of the user", "유저의 이미지 수"]),
    encourageInfo: t(["Encourage Info", "격려 정보"]).desc(["Encourage information of the user", "유저의 격려 정보"]),
    restrictInfo: t(["Restrict Info", "제한 정보"]).desc(["Restrict information of the user", "유저의 제한 정보"]),
    leaveInfo: t(["Leave Info", "탈퇴 정보"]).desc(["Leave information of the user", "유저의 탈퇴 정보"]),
    signupEndsAt: t(["Sign-up Ends At", "가입 마감"]).desc([
      "Until when the unfinished sign-up can be resumed",
      "끝나지 않은 가입을 이어서 할 수 있는 시각",
    ]),
    emptiedAt: t(["Emptied At", "개인정보 삭제 시각"]).desc([
      "When the row of a removed user lost what tells who they were",
      "삭제된 유저의 행에서 누구였는지 알려 주는 값이 지워진 시각",
    ]),
    verifies: t(["Verifies", "인증정보"]).desc(["Verification information of the user", "유저의 인증정보"]),
    verifiedEmails: t(["Verified Emails", "인증한 이메일"]).desc([
      "Email addresses the user proved after signing up, besides the account ID",
      "가입한 뒤에 유저가 인증한 이메일 주소. 아이디와 별개다",
    ]),
    appleRefreshToken: t(["Apple Refresh Token", "Apple 갱신 토큰"]).desc([
      "Refresh token of the latest Sign in with Apple, revoked at Apple when the account is removed",
      "마지막 Apple 로그인의 갱신 토큰. 계정을 삭제하면 Apple에서 철회한다",
    ]),
    roles: t(["Roles", "권한"]).desc(["Authorized roles of the user", "유저의 권한"]),
    playing: t(["Playing", "플레이 중"]).desc(["Services that the user is playing", "유저가 플레이 중인 서비스"]),
    isOnline: t(["Is Online", "온라인 상태"]).desc(["Online status of the user", "유저의 온라인 상태"]),
    lastLoginAt: t(["Last Login At", "최근 로그인"]).desc(["Latest login time of the user", "유저의 최근 로그인 시간"]),
    joinAt: t(["Join At", "가입일"]).desc(["Join date of the user", "유저의 가입일"]),
    profileStatus: t(["Profile Status", "프로필 상태"]).desc([
      "Profile approval status of the user",
      "유저의 프로필 승인 상태",
    ]),
    badgeCount: t(["Badge Count", "뱃지 수"]).desc(["Badge count of the user", "유저의 뱃지 수"]),
    status: t(["Status", "상태"]).desc(["Status of the user", "유저의 상태"]),
  }))
  .insight<UserInsight>((t) => ({}))
  .query<UserFilter>((fn) => ({
    byStatuses: fn(["By Statuses", "상태별 조회"]).arg((t) => ({
      statuses: t(["Statuses", "상태들"]).desc(["Statuses to search", "상태들로 조회"]),
    })),
    byNickname: fn(["By Nickname", "닉네임별 조회"]).arg((t) => ({
      nickname: t(["Nickname", "닉네임"]).desc(["Nickname to search", "닉네임으로 조회"]),
      status: t(["Status", "상태"]).desc(["Status to search", "상태로 조회"]),
    })),
    byAccountId: fn(["By Account ID", "아이디별 조회"]).arg((t) => ({
      accountId: t(["Account ID", "아이디"]).desc(["Account ID to search", "아이디로 조회"]),
      statuses: t(["Statuses", "상태들"]).desc(["Statuses to search", "상태들로 조회"]),
    })),
    byMailbox: fn(["By Email, Any Capitals", "이메일별 조회 (대소문자 무관)"]).arg((t) => ({
      accountId: t(["Email", "이메일"]).desc(["Email to search", "이메일로 조회"]),
      statuses: t(["Statuses", "상태들"]).desc(["Statuses to search", "상태들로 조회"]),
    })),
    byPhone: fn(["By Phone", "휴대폰 번호별 조회"]).arg((t) => ({
      phone: t(["Phone", "휴대폰 번호"]).desc(["Phone number to search", "휴대폰 번호로 조회"]),
      statuses: t(["Statuses", "상태들"]).desc(["Statuses to search", "상태들로 조회"]),
    })),
    byLoginAt: fn(["By Login At", "최근 로그인 시간별 조회"]).arg((t) => ({
      from: t(["From", "최근 로그인 시간"]).desc(["Last login time to search", "최근 로그인 시간으로 조회"]),
      to: t(["To", "끝"]).desc(["Last login time to search", "최근 로그인 시간으로 조회"]),
      statuses: t(["Statuses", "상태들"]).desc(["Statuses to search", "상태들로 조회"]),
    })),
  }))
  .sort<UserFilter>((t) => ({
    latestLoginAt: t(["Latest Login", "최근 로그인순"]).desc(["Most recently signed in first", "최근에 로그인한 순"]),
  }))
  .enum<Verify>("verify", (t) => ({
    naver: t(["Naver", "네이버"]).desc(["Naver verify", "네이버 인증"]),
    kakao: t(["Kakao", "카카오"]).desc(["Kakao verify", "카카오 인증"]),
    github: t(["Github", "깃허브"]).desc(["Github verify", "깃허브 인증"]),
    google: t(["Google", "구글"]).desc(["Google verify", "구글 인증"]),
    apple: t(["Apple", "애플"]).desc(["Apple verify", "애플 인증"]),
    facebook: t(["Facebook", "페이스북"]).desc(["Facebook verify", "페이스북 인증"]),
    wallet: t(["Wallet", "지갑"]).desc(["Wallet verify", "지갑 인증"]),
    password: t(["Password", "비밀번호"]).desc(["Password verify", "비밀번호 인증"]),
    phone: t(["Phone", "휴대폰 번호"]).desc(["Phone verify", "휴대폰 번호 인증"]),
    email: t(["Email", "이메일"]).desc(["Email verify", "이메일 인증"]),
  }))
  .enum<UserRole>("userRole", (t) => ({
    root: t(["Root", "루트"]).desc(["Root role", "루트 권한"]),
    admin: t(["Admin", "관리자"]).desc(["Admin role", "관리자 권한"]),
    user: t(["User", "사용자"]).desc(["User role", "사용자 권한"]),
    business: t(["Business", "비지니스"]).desc(["Business role", "비지니스 권한"]),
    guest: t(["Guest", "게스트"]).desc(["Guest role", "게스트 권한"]),
  }))
  .enum<ProfileStatus>("profileStatus", (t) => ({
    active: t(["Active", "활성"]).desc(["Active profile status", "활성 프로필 상태"]),
    prepare: t(["Prepare", "준비"]).desc(["Prepare profile status", "준비 프로필 상태"]),
    applied: t(["Applied", "신청됨"]).desc(["Applied profile status", "신청됨 프로필 상태"]),
    reapplied: t(["Reapplied", "재신청됨"]).desc(["Reapplied profile status", "재신청됨 프로필 상태"]),
    approved: t(["Approved", "승인됨"]).desc(["Approved profile status", "승인됨 프로필 상태"]),
    featured: t(["Featured", "주목받는"]).desc(["Featured profile status", "주목받는 프로필 상태"]),
    reserved: t(["Reserved", "예약됨"]).desc(["Reserved profile status", "예약됨 프로필 상태"]),
    rejected: t(["Rejected", "거부됨"]).desc(["Rejected profile status", "거부됨 프로필 상태"]),
  }))
  .enum<UserStatus>("userStatus", (t) => ({
    prepare: t(["Prepare", "준비"]).desc(["Prepare status", "준비 상태"]),
    active: t(["Active", "활성"]).desc(["Active status", "활성 상태"]),
    dormant: t(["Dormant", "휴면"]).desc(["Dormant status", "휴면 상태"]),
    restricted: t(["Restricted", "제한됨"]).desc(["Restricted status", "제한됨 상태"]),
  }))
  .slice<UserSlice>((fn) => ({}))
  .endpoint<UserEndpoint>((fn) => ({
    addBadgeCount: fn(["Add Badge Count", "뱃지 수 증가"])
      .desc(["API to add a badge count", "뱃지 수를 증가하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    subBadgeCount: fn(["Sub Badge Count", "뱃지 수 감소"])
      .desc(["API to sub a badge count", "뱃지 수를 감소하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    getUserIdHasNickname: fn(["Get User ID with Nickname", "닉네임을 가진 유저 ID 조회"])
      .desc(["API to get the user ID with a given nickname", "주어진 닉네임을 가진 유저 ID를 조회하는 API"])
      .arg((t) => ({
        nickname: t(["Nickname", "닉네임"]).desc(["Nickname", "닉네임"]),
      })),
    getSelf: fn(["Get Self", "자기 자신 조회"]).desc(["API to get the self", "자기 자신을 조회하는 API"]),
    signinWithSignToken: fn(["Sign in with Sign Token", "서명 토큰으로 로그인"])
      .desc(["API to sign in with a sign token", "서명 토큰으로 로그인하는 API"])
      .arg((t) => ({
        signToken: t(["Sign Token", "서명 토큰"]).desc(["Sign Token", "서명 토큰"]),
      })),
    signoutUser: fn(["Sign out", "로그아웃"])
      .desc([
        "Sign out the member, and the administrator signed in beside them",
        "회원과 그 옆에 로그인된 관리자를 함께 로그아웃하는 API",
      ])
      .arg((t) => ({
        pushDeviceId: t(["Push Device ID", "푸시 기기 ID"]).desc([
          "The installation whose push token leaves with the session",
          "세션과 함께 푸시 토큰을 지울 설치본",
        ]),
        refreshToken: t(["Refresh Token", "갱신 토큰"]).desc([
          "The session to end when the access token has run out; empty where the cookie carries it",
          "접근 토큰이 만료됐을 때 끝낼 세션. 쿠키가 싣는 곳에서는 비운다",
        ]),
        adminRefreshToken: t(["Admin Refresh Token", "관리자 갱신 토큰"]).desc([
          "The session of the administrator signed in beside; empty where the cookie carries it",
          "옆에 로그인된 관리자의 세션. 쿠키가 싣는 곳에서는 비운다",
        ]),
      })),
    activateUser: fn(["Activate User", "유저 활성화"])
      .desc(["API to activate a user", "유저를 활성화하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    activateUserWithAgreePolicies: fn(["Agree and Activate User", "약관 동의 후 유저 활성화"])
      .desc([
        "Record the agreed policies and activate the user in one step, or neither",
        "동의한 약관 기록과 유저 활성화를 한 번에, 하나라도 안 되면 둘 다 하지 않는 API",
      ])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        agreePolicies: t(["Agree Policies", "동의 약관"]).desc(["Policies agreed on", "동의한 약관 목록"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    activateUserByAdmin: fn(["Activate User by Admin", "관리자에 의한 유저 활성화"])
      .desc([
        "Open a prepare user's account without the signup policy or a session",
        "가입 정책과 세션 발급 없이 가입 대기 사용자의 계정을 엽니다",
      ])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    removeUser: fn(["Remove User", "유저 삭제"])
      .desc(["API to remove a user", "유저를 삭제하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    generatePrepareUser: fn(["Generate Prepare User", "준비 유저 생성"])
      .desc(["API to generate a prepare user", "준비 유저를 생성하는 API"])
      .arg((t) => ({
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    setNicknameOfSelf: fn(["Set Nickname of Self", "자기 자신 닉네임 설정"])
      .desc(["API to set the nickname of the self", "자기 자신의 닉네임을 설정하는 API"])
      .arg((t) => ({
        nickname: t(["Nickname", "닉네임"]).desc(["Nickname", "닉네임"]),
      })),
    setLeaveInfoOfSelf: fn(["Set Leave Info of Self", "자기 자신 탈퇴 정보 설정"])
      .desc(["API to set the leave info of the self", "자기 자신의 탈퇴 정보를 설정하는 API"])
      .arg((t) => ({
        leaveInfo: t(["Leave Info", "탈퇴 정보"]).desc(["Leave Info", "탈퇴 정보"]),
      })),
    leaveSelf: fn(["Leave Service", "회원 탈퇴"])
      .desc([
        "Remove the caller's own account, writing the leaving survey only once the removal is done",
        "자기 계정을 삭제하고, 삭제가 끝난 뒤에만 탈퇴 설문을 기록하는 API",
      ])
      .arg((t) => ({
        leaveInfo: t(["Leave Info", "탈퇴 정보"]).desc(["The leaving survey, or none", "탈퇴 설문, 없으면 비움"]),
      })),
    leaveAndSignoutSelf: fn(["Leave and Sign Out", "탈퇴 후 로그아웃"])
      .desc([
        "Remove the caller's own account and end its session on this device in one call",
        "자기 계정을 삭제하고 이 기기의 세션까지 한 번에 끝내는 API",
      ])
      .arg((t) => ({
        leaveInfo: t(["Leave Info", "탈퇴 정보"]).desc(["The leaving survey, or none", "탈퇴 설문, 없으면 비움"]),
        pushDeviceId: t(["Push Device ID", "푸시 기기 ID"]).desc([
          "The device whose push registration leaves with the session",
          "세션과 함께 푸시 등록을 지울 기기",
        ]),
        adminRefreshToken: t(["Admin Refresh Token", "관리자 갱신 토큰"]).desc([
          "The session of the administrator signed in beside; empty where the cookie carries it",
          "옆에 로그인된 관리자의 세션. 쿠키가 싣는 곳에서는 비운다",
        ]),
      })),
    myAccountId: fn(["My Account ID", "내 아이디 조회"]).desc(["API to get my account ID", "내 아이디를 조회하는 API"]),
    userExistsHasAccountId: fn(["User Exists Has Account ID", "유저 존재 여부 조회"])
      .desc([
        "API to check if a user exists with a given account ID",
        "주어진 아이디를 가진 유저 존재 여부를 조회하는 API",
      ])
      .arg((t) => ({
        accountId: t(["Account ID", "아이디"]).desc(["Account ID", "아이디"]),
      })),
    setAccountIdInPrepareUser: fn(["Set Account ID in Prepare User", "준비 유저 아이디 설정"])
      .desc(["API to set the account ID in a prepare user", "준비 유저의 아이디를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        accountId: t(["Account ID", "아이디"]).desc(["Account ID", "아이디"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    setPasswordInPrepareUser: fn(["Set Password in Prepare User", "준비 유저 비밀번호 설정"])
      .desc(["API to set the password in a prepare user", "준비 유저의 비밀번호를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        accountId: t(["Account ID", "아이디"]).desc(["Account ID", "아이디"]),
        password: t(["Password", "비밀번호"]).desc(["Password", "비밀번호"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    signinWithPassword: fn(["Sign in with Password", "비밀번호로 로그인"])
      .desc(["API to sign in with a password", "비밀번호로 로그인하는 API"])
      .arg((t) => ({
        accountId: t(["Account ID", "아이디"]).desc(["Account ID", "아이디"]),
        password: t(["Password", "비밀번호"]).desc(["Password", "비밀번호"]),
      })),
    changePassword: fn(["Change Password", "비밀번호 변경"])
      .desc(["API to change the password", "비밀번호를 변경하는 API"])
      .arg((t) => ({
        password: t(["Password", "비밀번호"]).desc(["Password", "비밀번호"]),
        prevPassword: t(["Previous Password", "이전 비밀번호"]).desc(["Previous Password", "이전 비밀번호"]),
      })),
    requestPhoneCodeForSetPassword: fn(["Request Phone Code for Set Password", "비밀번호 설정을 위한 휴대폰 인증 요청"])
      .desc(["API to request a phone code for setting a password", "비밀번호 설정을 위한 휴대폰 인증 요청을 하는 API"])
      .arg((t) => ({
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        hash: t(["Hash", "해시"]).desc(["Hash", "해시"]),
      })),
    getSignTokenForSetPassword: fn(["Get Sign Token for Set Password", "비밀번호 설정을 위한 서명 토큰 조회"])
      .desc(["API to get a sign token for setting a password", "비밀번호 설정을 위한 서명 토큰을 조회하는 API"])
      .arg((t) => ({
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        phoneCode: t(["Phone Code", "휴대폰 인증번호"]).desc(["Phone Code", "휴대폰 인증번호"]),
      })),
    setPasswordWithSignToken: fn(["Set Password with Sign Token", "서명 토큰으로 비밀번호 설정"])
      .desc(["API to set a password with a sign token", "서명 토큰으로 비밀번호를 설정하는 API"])
      .arg((t) => ({
        password: t(["Password", "비밀번호"]).desc(["Password", "비밀번호"]),
        signToken: t(["Sign Token", "서명 토큰"]).desc(["Sign Token", "서명 토큰"]),
      })),
    resetPassword: fn(["Reset Password", "비밀번호 초기화"])
      .desc(["API to reset a password", "비밀번호를 초기화하는 API"])
      .arg((t) => ({
        accountId: t(["Account ID", "아이디"]).desc(["Account ID", "아이디"]),
      })),
    requestEmailCodeInPrepareUser: fn(["Request Email Code in Prepare User", "준비 유저 이메일 인증번호 요청"])
      .desc([
        "Mail a six-digit code to the email address of a user who is still signing up",
        "가입 중인 유저의 이메일로 6자리 인증번호를 보내는 API",
      ])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    verifyEmailInPrepareUser: fn(["Verify Email in Prepare User", "준비 유저 이메일 인증"])
      .desc([
        "Confirm a signing-up user's email address with the code mailed to it",
        "메일로 받은 인증번호로 가입 중인 유저의 이메일을 인증하는 API",
      ])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        emailCode: t(["Email Code", "이메일 인증번호"]).desc(["Email Code", "이메일 인증번호"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    requestEmailCodeInActiveUser: fn(["Request Email Code in Active User", "활성 유저 이메일 인증번호 요청"])
      .desc([
        "Mail a six-digit code to an email address the signed-in user names, to prove it is theirs",
        "로그인한 유저가 적은 이메일 주소로, 그 주소가 자기 것임을 증명할 6자리 인증번호를 보내는 API",
      ])
      .arg((t) => ({
        email: t(["Email", "이메일"]).desc(["The address to prove", "증명할 이메일 주소"]),
      })),
    verifyEmailInActiveUser: fn(["Verify Email in Active User", "활성 유저 이메일 인증"])
      .desc([
        "Prove an email address with the code mailed to it; the account ID does not change",
        "메일로 받은 인증번호로 이메일 주소를 증명하는 API. 아이디는 바뀌지 않는다",
      ])
      .arg((t) => ({
        email: t(["Email", "이메일"]).desc(["The address the code was mailed to", "인증번호를 받은 이메일 주소"]),
        emailCode: t(["Email Code", "이메일 인증번호"]).desc(["Email Code", "이메일 인증번호"]),
      })),
    verifiedEmailsOfSelf: fn(["My Verified Emails", "내 인증 이메일 조회"]).desc([
      "List the addresses invitations to this account trust, marking the one it signs in with",
      "이 계정 앞으로 온 초대가 믿는 주소 목록을 조회하는 API. 로그인 주소를 표시한다",
    ]),
    removeVerifiedEmailOfSelf: fn(["Remove My Verified Email", "내 인증 이메일 삭제"])
      .desc([
        "Stop trusting an address proven after sign-up: invitations sent to it are no longer listed or accepted, while invitations already bound to the account stay",
        "가입한 뒤 인증한 주소를 삭제하는 API. 그 주소로 온 초대는 더 보이지 않고 수락할 수 없지만, 이미 계정에 연결된 초대는 그대로 남는다",
      ])
      .arg((t) => ({
        email: t(["Email", "이메일"]).desc(["The verified address to remove", "삭제할 인증 이메일 주소"]),
      })),
    userExistsHasPhone: fn(["User Exists Has Phone", "휴대폰 번호 가입 여부 조회"])
      .desc(["Whether an account already uses this phone number", "이 휴대폰 번호로 가입한 계정이 있는지 조회합니다"])
      .arg((t) => ({
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
      })),
    setPhoneInPrepareUser: fn(["Set Phone in Prepare User", "준비 유저 휴대폰 번호 설정"])
      .desc(["API to set the phone number in a prepare user", "준비 유저의 휴대폰 번호를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        hash: t(["Hash", "해시"]).desc(["Hash", "해시"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    verifyPhoneInPrepareUser: fn(["Verify Phone in Prepare User", "준비 유저 휴대폰 인증"])
      .desc(["API to verify a phone number in a prepare user", "준비 유저의 휴대폰 인증을 하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        phoneCode: t(["Phone Code", "휴대폰 인증번호"]).desc(["Phone Code", "휴대폰 인증번호"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    requestPhoneCodeForChangePhone: fn(["Request Phone Code for Change Phone", "휴대폰 번호 변경 인증 요청"])
      .desc([
        "Text a code to the new phone number before it replaces the current one",
        "현재 번호를 바꾸기 전에 새 번호로 인증번호를 보냅니다",
      ])
      .arg((t) => ({
        phone: t(["Phone", "휴대폰 번호"]).desc(["The new phone number", "새 휴대폰 번호"]),
        hash: t(["Hash", "해시"]).desc(["App hash for SMS retrieval", "SMS 자동 인식용 앱 해시"]),
      })),
    setPhoneInActiveUser: fn(["Set Phone in Active User", "활성화 유저 휴대폰 번호 설정"])
      .desc(["API to set the phone number in an active user", "활성화 유저의 휴대폰 번호를 설정하는 API"])
      .arg((t) => ({
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        phoneCode: t(["Phone Code", "휴대폰 인증번호"]).desc(["Phone Code", "휴대폰 인증번호"]),
      })),
    requestPhoneCodeForSignin: fn(["Request Phone Code for Signin", "로그인을 위한 휴대폰 인증 요청"])
      .desc(["API to request a phone code for signin", "로그인을 위한 휴대폰 인증 요청을 하는 API"])
      .arg((t) => ({
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        hash: t(["Hash", "해시"]).desc(["Hash", "해시"]),
      })),
    getSignTokenForSignin: fn(["Get Sign Token for Signin", "로그인을 위한 서명 토큰 조회"])
      .desc(["API to get a sign token for signin", "로그인을 위한 서명 토큰을 조회하는 API"])
      .arg((t) => ({
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        phoneCode: t(["Phone Code", "휴대폰 인증번호"]).desc(["Phone Code", "휴대폰 인증번호"]),
      })),
    setPasswordInPrepareUserWithSignToken: fn(["Set Password with Sign Token", "서명 토큰으로 가입 비밀번호 설정"])
      .desc([
        "API to set a preparing user's password once the email is verified",
        "메일 인증을 마친 가입 유저의 비밀번호를 설정하는 API",
      ])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        password: t(["Password", "비밀번호"]).desc(["Password", "비밀번호"]),
        signToken: t(["Sign Token", "서명 토큰"]).desc(["Sign Token", "서명 토큰"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    requestEmailCodeForResetPassword: fn(["Request Reset Code", "비밀번호 재설정 메일 요청"])
      .desc([
        "API to email a verification code for resetting a password",
        "비밀번호 재설정을 위한 인증 코드를 메일로 보내는 API",
      ])
      .arg((t) => ({ accountId: t(["Account ID", "계정 ID"]).desc(["Account ID", "계정 ID"]) })),
    verifyEmailCodeForResetPassword: fn(["Verify Reset Code", "비밀번호 재설정 메일 확인"])
      .desc([
        "API to verify the reset code and return a sign token",
        "재설정 인증 코드를 확인하고 서명 토큰을 내주는 API",
      ])
      .arg((t) => ({
        accountId: t(["Account ID", "계정 ID"]).desc(["Account ID", "계정 ID"]),
        emailCode: t(["Email Code", "메일 인증번호"]).desc(["Email Code", "메일 인증번호"]),
      })),
    resetPasswordWithSignToken: fn(["Reset Password with Sign Token", "서명 토큰으로 비밀번호 재설정"])
      .desc(["API to set a new password with a sign token", "서명 토큰으로 새 비밀번호를 설정하는 API"])
      .arg((t) => ({
        accountId: t(["Account ID", "계정 ID"]).desc(["Account ID", "계정 ID"]),
        password: t(["Password", "비밀번호"]).desc(["Password", "비밀번호"]),
        signToken: t(["Sign Token", "서명 토큰"]).desc(["Sign Token", "서명 토큰"]),
      })),
    addUserRole: fn(["Add User Role", "유저 권한 추가"])
      .desc(["API to add a role to a user", "유저에 권한을 추가하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        role: t(["Role", "권한"]).desc(["Role", "권한"]),
      })),
    subUserRole: fn(["Subtract User Role", "유저 권한 제거"])
      .desc(["API to subtract a role from a user", "유저로부터 권한을 제거하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        role: t(["Role", "권한"]).desc(["Role", "권한"]),
      })),
    restrictUser: fn(["Restrict User", "유저 제한"])
      .desc(["API to restrict a user", "유저를 제한하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        reason: t(["Restriction Reason", "제한 사유"]).desc(["Restriction Reason", "제한 사유"]),
        until: t(["Restriction Until", "제한 기간"]).desc([
          "When the restriction ends; empty to last until an admin lifts it",
          "제한이 끝나는 때, 비우면 운영자가 풀 때까지",
        ]),
      })),
    releaseUser: fn(["Release User", "유저 해제"])
      .desc(["API to release a user from restriction", "유저의 제한을 해제하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    getRestrictInfo: fn(["Get Restrict Info", "유저 제한 정보 조회"])
      .desc(["API to get the restrict info of a user", "유저의 제한 정보를 조회하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    setAccountIdByAdmin: fn(["Set Account ID by Admin", "관리자에 의한 유저 아이디 설정"])
      .desc(["API to set the account ID by an admin", "관리자에 의해 유저 아이디를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        accountId: t(["Account ID", "아이디"]).desc(["Account ID", "아이디"]),
        toAnotherPerson: t(["To Another Person", "다른 사람에게 넘김"]).desc([
          "The account goes to another person, so its member is signed out on every device",
          "계정을 다른 사람이 쓰게 되어 기존 회원을 모든 기기에서 로그아웃시킵니다",
        ]),
      })),
    setPasswordByAdmin: fn(["Set Password by Admin", "관리자에 의한 유저 비밀번호 설정"])
      .desc(["API to set the password by an admin", "관리자에 의해 유저 비밀번호를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        password: t(["Password", "비밀번호"]).desc(["Password", "비밀번호"]),
      })),
    setPhoneByAdmin: fn(["Set Phone by Admin", "관리자에 의한 유저 휴대폰 번호 설정"])
      .desc(["API to set the phone number by an admin", "관리자에 의해 유저 휴대폰 번호를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        phone: t(["Phone", "휴대폰 번호"]).desc(["Phone", "휴대폰 번호"]),
        toAnotherPerson: t(["To Another Person", "다른 사람에게 넘김"]).desc([
          "The account goes to another person, so its member is signed out on every device",
          "계정을 다른 사람이 쓰게 되어 기존 회원을 모든 기기에서 로그아웃시킵니다",
        ]),
      })),
    getAccessTokenByAdmin: fn(["Get Access Token by Admin", "관리자에 의한 유저 액세스 토큰 조회"])
      .desc(["API to get the access token by an admin", "관리자에 의해 유저 액세스 토큰을 조회하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    getEncourageInfo: fn(["Get Encourage Info", "유저 응원 정보 조회"])
      .desc(["API to get the encourage info of a user", "유저의 응원 정보를 조회하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
      })),
    setJourneyByAdmin: fn(["Set Journey by Admin", "관리자에 의한 유저 여정 상태 설정"])
      .desc(["API to set the journey by an admin", "관리자에 의해 유저 여정 상태를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        journey: t(["Journey", "여정"]).desc(["Journey", "여정"]),
      })),
    setInquiryByAdmin: fn(["Set Inquiry by Admin", "관리자에 의한 유저 획득 상태 설정"])
      .desc(["API to set the inquiry by an admin", "관리자에 의해 유저 획득를 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        inquiry: t(["Inquiry", "획득"]).desc(["Inquiry", "획득"]),
      })),
    setNameOfPrepareUser: fn(["Set Name of Prepare User", "준비 유저 이름 설정"])
      .desc(["API to set the name of a prepare user", "준비 유저의 이름을 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        name: t(["Name", "이름"]).desc(["Name", "이름"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    setAgreePoliciesOfPrepareUser: fn(["Set Agree Policies of Prepare User", "준비 유저 동의 정책 설정"])
      .desc(["API to set the agree policies of a prepare user", "준비 유저의 동의 정책을 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        agreePolicies: t(["Agree Policies", "동의 정책"]).desc(["Agree Policies", "동의 정책"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    setNotiSettingOfUser: fn(["Set Noti Setting of User", "유저 알림 설정 설정"])
      .desc(["API to set the noti setting of a user", "유저의 알림 설정을 설정하는 API"])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        notiSetting: t(["Noti Setting", "알림 설정"]).desc(["Noti Setting", "알림 설정"]),
      })),
    addNotiDeviceTokenOfSelf: fn(["Add Noti Device Tokens of Self", "유저 알림 디바이스 토큰 추가"])
      .desc(["API to add the noti device tokens of a self", "유저의 알림 디바이스 토큰을 추가하는 API"])
      .arg((t) => ({
        deviceToken: t(["Device Token", "디바이스 토큰"]).desc([
          "This device's push token and the service it goes through",
          "이 기기의 푸시 토큰과 발송 경로",
        ]),
      })),
    subNotiDeviceTokenOfSelf: fn(["Subtract Noti Device Tokens of Self", "유저 알림 디바이스 토큰 제거"])
      .desc(["API to subtract the noti device tokens of a self", "유저의 알림 디바이스 토큰을 제거하는 API"])
      .arg((t) => ({
        notiDeviceToken: t(["Noti Device Token", "알림 디바이스 토큰"]).desc([
          "Noti Device Token",
          "알림 디바이스 토큰",
        ]),
      })),
    hasNotiDeviceTokenOfSelf: fn(["Push Registered on This Device", "이 기기 푸시 등록 여부"])
      .desc([
        "API to tell whether this device's push token is registered for the signed-in user",
        "이 기기의 푸시 토큰이 로그인한 유저에게 등록되어 있는지 알려주는 API",
      ])
      .arg((t) => ({
        notiDeviceToken: t(["Noti Device Token", "알림 디바이스 토큰"]).desc([
          "Noti Device Token",
          "알림 디바이스 토큰",
        ]),
      })),
    notiSettingOfSelf: fn(["Noti Setting of Self", "내 알림 설정"]).desc([
      "API to read the noti setting of the signed-in user",
      "로그인한 유저의 알림 설정을 조회하는 API",
    ]),
    github: fn(["Github", "깃허브"]).desc(["Github", "깃허브"]),
    githubCallback: fn(["Github Callback", "깃허브 콜백"]).desc(["Github Callback", "깃허브 콜백"]),
    google: fn(["Google", "구글"]).desc(["Google", "구글"]),
    googleCallback: fn(["Google Callback", "구글 콜백"]).desc(["Google Callback", "구글 콜백"]),
    naver: fn(["Naver", "네이버"]).desc(["Naver", "네이버"]),
    naverCallback: fn(["Naver Callback", "네이버 콜백"]).desc(["Naver Callback", "네이버 콜백"]),
    exchangeSsoCode: fn(["Exchange SSO Code", "SSO 코드 교환"])
      .desc([
        "Exchanges a native app's one-time SSO code and PKCE verifier for a session or a sign-up",
        "네이티브 앱의 일회용 SSO 코드와 PKCE verifier를 세션 또는 가입으로 교환",
      ])
      .arg((t) => ({
        code: t(["Code", "코드"]).desc(["One-time code from the SSO deep link", "SSO 딥링크로 받은 일회용 코드"]),
        codeVerifier: t(["Code Verifier", "코드 검증값"]).desc([
          "PKCE verifier the app generated at the start",
          "앱이 시작할 때 만든 PKCE 검증값",
        ]),
      })),
    apple: fn(["Apple", "애플"]).desc(["Apple", "애플"]),
    appleCallback: fn(["Apple Callback", "애플 콜백"])
      .desc(["Apple Callback", "애플 콜백"])
      .arg((t) => ({
        payload: t(["Payload", "페이로드"]).desc(["Payload", "페이로드"]),
      })),
    kakao: fn(["Kakao", "카카오"]).desc(["Kakao", "카카오"]),
    kakaoCallback: fn(["Kakao Callback", "카카오 콜백"]).desc(["Kakao Callback", "카카오 콜백"]),
    facebook: fn(["Facebook", "페이스북"]).desc(["Facebook", "페이스북"]),
    facebookCallback: fn(["Facebook Callback", "페이스북 콜백"]).desc(["Facebook Callback", "페이스북 콜백"]),
    setNicknameOfPrepareUser: fn(["Set nickname of prepare user", "준비중 유저의 닉네임을 설정합니다."])
      .desc(["Set nickname of prepare user", "준비중 유저의 닉네임을 설정합니다."])
      .arg((t) => ({
        userId: t(["User ID", "유저 ID"]).desc(["User ID", "유저 ID"]),
        nickname: t(["Nickname", "닉네임"]).desc(["Nickname", "닉네임"]),
        signupToken: t(["Signup Token", "가입 진행 토큰"]).desc([
          "Proof of the sign-up the call continues",
          "이어서 진행하는 가입의 증명",
        ]),
      })),
    refreshJwt: fn(["Refresh JWT", "JWT 갱신"])
      .desc(["Refresh JWT", "JWT 갱신"])
      .arg((t) => ({
        refreshToken: t(["Refresh Token", "리프레시 토큰"]).desc(["Refresh Token", "리프레시 토큰"]),
        attemptId: t(["Attempt ID", "시도 ID"]).desc([
          "Random id repeated until this refresh is answered",
          "이 갱신이 응답받을 때까지 되풀이해 보내는 임의의 ID",
        ]),
      })),
  }))
  .error({
    invalidPasswordLength: ["Use at least {min} characters for the password", "비밀번호는 {min}자 이상이어야 합니다."],
    invalidPurgeAfterDays: [
      "`leave.purgeAfterDays` takes zero or more days, got {days}",
      "`leave.purgeAfterDays`에는 0 이상의 일수를 적습니다. 받은 값: {days}",
    ],
    invalidNicknameLength: ["A nickname is 1 to {max} characters", "닉네임은 1~{max}자로 입력해 주세요."],
    ssoProviderFailed: [
      "{type} sign-in did not answer. Try again",
      "{type} 로그인이 응답하지 않았습니다. 다시 시도해 주세요.",
    ],
    ssoEmailNotVerified: [
      "Verify your email with {type} first, then sign in again",
      "{type}에서 이메일 인증을 마친 뒤 다시 로그인해 주세요.",
    ],
    ssoStateMismatch: [
      "This sign-in was not started in this browser. Start again",
      "이 브라우저에서 시작한 로그인이 아닙니다. 처음부터 다시 시도해 주세요.",
    ],
    ssoCancelled: ["Sign-in was cancelled", "로그인이 취소되었습니다."],
    invalidCredentials: ["The account ID or password is wrong", "아이디 또는 비밀번호가 올바르지 않습니다."],
    tooManySigninAttempts: [
      "Too many failed sign-ins. Try again in 15 minutes",
      "로그인 실패가 너무 많습니다. 15분 후에 다시 시도해 주세요.",
    ],
    tooManyCodeFailures: [
      "Too many wrong codes. Try again tomorrow",
      "인증번호를 너무 많이 틀렸습니다. 내일 다시 시도해 주세요.",
    ],
    userRestricted: ["This account is restricted until {until}", "{until}까지 이용이 제한된 계정입니다."],
    userRestrictedIndefinitely: [
      "This account is restricted until an administrator lifts it",
      "운영자가 풀 때까지 이용이 제한된 계정입니다.",
    ],
    userNotRestricted: ["This account is not restricted", "이용 제한 상태가 아닌 계정입니다."],
    resetMailFailed: [
      "The reset mail could not be sent. Try again later",
      "재설정 메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.",
    ],
    verifiedEmailNotFound: ["That address is not among your verified emails", "인증한 이메일 목록에 없는 주소입니다."],
    signinEmailNotRemovable: [
      "Your sign-in address cannot be removed from your verified emails",
      "로그인 주소는 인증한 이메일에서 삭제할 수 없습니다.",
    ],
    emailVerifyNotSaved: [
      "The address could not be saved as verified. Ask for a new code and verify it again",
      "주소를 인증한 것으로 저장하지 못했습니다. 새 인증번호를 받아 다시 인증해야 합니다.",
    ],
    emailCodeMailFailed: [
      "Nothing confirms that the verification code mail went out. If none arrives, ask for a new code",
      "인증번호 메일이 발송되었는지 확인하지 못했습니다. 메일이 오지 않으면 새 인증번호를 요청하면 됩니다.",
    ],
    noAccount: ["No account exists. Sign up is needed,", "가입되지 않은 이메일입니다. 회원가입을 먼저 해주세요."],
    wrongPassword: ["Wrong password. Please try again.", "비밀번호가 틀렸습니다. 다시 시도해주세요."],
    userNotActive: ["User is not in active status", "유저가 활성 상태가 아닙니다"],
    userNotPrepare: ["User is not in prepare status", "유저가 준비 상태가 아닙니다"],
    noAccountId: ["No account ID", "계정 아이디가 없습니다"],
    accountIdAlreadyExists: ["This account ID already exists", "이미 존재하는 아이디입니다."],
    accountIdInOtherSpelling: [
      "This address is already in use in another spelling. Sign in with that account.",
      "이 주소는 다른 표기로 이미 가입되어 있어요. 그 계정으로 로그인해 주세요.",
    ],
    resignupNotAvailable: ["Retry after {days, plural, one {# day} other {# days}}", "{days}일 후에 다시 시도해주세요"],
    noAccountIdInUser: ["No accountId in this user", "이 유저에 아이디가 없습니다"],
    invalidAccountId: ["Invalid accountId", "유효하지 않은 아이디입니다"],
    signupAccountIdNotEmail: ["Sign up with an email address", "이메일 주소로 가입해야 합니다."],
    signupNotAllowed: ["You cannot sign up here with this account", "이 계정으로는 가입할 수 없습니다"],
    memberSsoNotAllowed: ["Members cannot sign in with {ssoType}", "회원은 {ssoType} 로그인을 쓸 수 없습니다"],
    noPasswordInUser: ["No password in this user", "이 유저에 비밀번호가 없습니다"],
    noSsoTypeInUser: ["No ssoType in this user", "이 유저에 해당 SSO 유형이 없습니다"],
    ssoCallbackSchemeNotAllowed: [
      "{scheme} is not an allowed SSO callback scheme",
      "{scheme}은(는) 허용된 SSO 콜백 스킴이 아닙니다",
    ],
    invalidSsoCode: [
      "The SSO code is unknown, expired or already used",
      "SSO 코드가 없거나 만료되었거나 이미 사용되었습니다",
    ],
    tooManyPhoneCodes: ["Too many phone codes, try later", "인증번호 요청이 너무 많습니다. 나중에 다시 시도해주세요"],
    phoneAlreadyExists: ["Phone already exists", "이미 존재하는 휴대폰 번호입니다"],
    invalidPhoneNumber: ["Invalid phone number", "유효하지 않은 휴대폰 번호입니다"],
    phoneNumberUnchanged: ["Already set the same phone number", "이미 동일한 휴대폰 번호로 설정되어 있습니다"],
    noVerifiesInUser: ["No verifies {ssoType} in this user", "이 유저에 {ssoType} 인증 정보가 없습니다"],
    imageNotUploadedBySelf: [
      "Only photos you uploaded yourself can go on your profile",
      "직접 올린 사진만 프로필에 쓸 수 있습니다.",
    ],
    userNotActivated: ["Not activated yet", "아직 활성화되지 않았습니다"],
    invalidPhoneCode: ["Invalid phone code", "유효하지 않은 인증번호입니다"],
    invalidSignToken: ["Invalid sign token", "유효하지 않은 서명 토큰입니다"],
    resetRetryLater: ["Retry after 3 minutes", "3분 후에 다시 시도해주세요"],
    tooManyEmailCodes: [
      "Too many codes were sent to this email. Try again in an hour.",
      "이 이메일로 인증번호를 너무 많이 요청했습니다. 1시간 뒤에 다시 시도해주세요.",
    ],
    tooManyDomainSignups: [
      "Too many people signed up with this mail domain just now. Try again in an hour.",
      "이 메일 도메인으로 가입하려는 요청이 너무 많습니다. 1시간 뒤에 다시 시도해주세요.",
    ],
    invalidEmailCode: ["Invalid or expired email code", "인증번호가 틀렸거나 만료되었습니다."],
    signupNotVerified: [
      "Your email address or phone is not verified yet. Go back and enter the code you were sent",
      "이메일 주소나 휴대폰이 아직 인증되지 않았습니다. 이전 화면으로 돌아가 받은 인증번호를 입력해 주세요.",
    ],
    invalidSignupToken: [
      "The sign-up has expired. Start again",
      "가입 진행이 만료되었습니다. 처음부터 다시 진행해 주세요.",
    ],
    noRefreshToken: ["No refresh token", "리프레시 토큰이 없습니다"],
    unauthorized: ["Unauthorized", "권한이 없습니다"],
  })
  .translate({
    setAccountIdByAdminInvalid: [
      "Use at least four characters, and keep the email form when the account signs in with one.",
      "4자 이상이어야 하고, 이메일로 로그인하는 계정이면 이메일 형식을 유지해야 한다.",
    ],
    setPasswordByAdminInvalid: ["Use 8 to 20 characters.", "8자 이상 20자 이내로 입력해야 한다."],
    setPhoneByAdminInvalid: ["Enter a phone number.", "휴대폰 번호를 입력해야 한다."],
    toAnotherPerson: ["This account goes to another person", "이 계정을 다른 사람이 쓰게 됩니다"],
    toAnotherPersonDesc: [
      "The member is signed out on every device, and any passkeys are removed. The password stays, so set a new one too.",
      "기존 회원은 모든 기기에서 로그아웃되고 패스키도 삭제됩니다. 비밀번호는 그대로이니 새로 설정해 주세요.",
    ],
    prevPassword: ["Password", "기존 비밀번호"],
    newPassword: ["New Password", "새 비밀번호"],
    passwordConfirm: ["Confirm Password", "비밀번호 확인"],
    changePassword: ["Change Password", "비밀번호 변경"],
    forgotPassword: ["Forgot password?", "비밀번호 찾기"],
    forgotPasswordDesc: [
      "Enter your account ID or E-mail to receive temporal password.",
      "임시비밀번호 발급을 위한 아이디 또는 이메일을 입력하세요.",
    ],
    sendResetEmail: ["Send reset e-mail", "재설정 이메일 발송"],
    signup: ["Create new account", "회원가입"],
    signWithGithub: ["Sign in with Github", "Github로 시작하기"],
    signWithGoogle: ["Sign in with Google", "구글로 시작하기"],
    ssoWaitTitle: ["Continue in your browser", "브라우저에서 로그인을 계속하세요"],
    ssoWaitDesc: [
      "A sign-in page opened in your browser. Finish signing in there and you will come back here on your own.",
      "기본 브라우저에 로그인 페이지가 열렸습니다. 그곳에서 로그인을 마치면 이 앱으로 자동으로 돌아옵니다.",
    ],
    ssoWaitReopen: ["Open the browser again", "브라우저 다시 열기"],
    ssoWaitCancel: ["Cancel", "취소"],
    ssoSigninFailed: ["Sign-in did not finish. Please try again.", "로그인을 완료하지 못했습니다. 다시 시도해주세요."],
    signWithFacebook: ["Sign in with Facebook", "페이스북로 시작하기"],
    signWithTwitter: ["Sign in with Twitter", "트위터로 시작하기"],
    signWithNaver: ["Sign in with Naver", "네이버로 시작하기"],
    signWithKakao: ["Sign in with Kakao", "카카오로 시작하기"],
    signWithApple: ["Sign in with Apple", "Apple로 시작하기"],
    signingIn: ["Signing in…", "로그인 중…"],
    signChecking: ["Checking…", "확인 중…"],
    signFailed: ["That didn't go through. Try again.", "처리하지 못했습니다. 다시 시도해 주세요."],
    accountIdPlaceholder: ["ID or E-mail", "아이디 (이메일)"],
    passwordPlaceholder: ["Password", "비밀번호"],
    noEmail: ["Enter your email address.", "이메일 주소를 입력해 주세요."],
    checkEmail: ["Check the email address.", "이메일 주소를 확인해 주세요."],
    noPassword: ["Enter your password.", "비밀번호를 입력해 주세요."],
    checkPassword: ["Check the password.", "비밀번호를 확인해 주세요."],
    phonePlaceholder: ["Please enter without '-'.", "'-' 없이 입력해주세요."],
    phoneCodePlaceholder: ["Phone Code", "인증번호"],
    verificationCode: ["Verification code", "인증번호"],
    pushNotifications: ["Push notifications", "푸시 알림"],
    accountNotFoundError: ["No account exists.", "존재하지 않는 이메일입니다."],
    noAccountError: ["No account exists. Sign up is needed,", "가입되지 않은 이메일입니다. 회원가입을 먼저 해주세요."],
    wrongPasswordError: ["Wrong password. Please try again.", "비밀번호가 틀렸습니다. 다시 시도해주세요."],
    accountIdAlreadyExistsError: ["Account ID already exists.", "이미 존재하는 아이디입니다."],
    changeAccountIdLoading: ["Changing Account ID...", "아이디 변경중..."],
    changeAccountIdSuccess: ["Account ID changed successfully.", "아이디가 변경되었습니다."],
    changePasswordLoading: ["Changing Password...", "비밀번호 변경중..."],
    changePasswordSuccess: ["Password changed successfully.", "비밀번호가 변경되었습니다."],
    changePhoneLoading: ["Changing Phone Number...", "휴대폰 번호 변경중..."],
    changePhoneSuccess: ["Phone Number changed successfully.", "휴대폰 번호가 변경되었습니다."],
    createUserLoading: ["Creating User...", "유저 생성중..."],
    createUserSuccess: ["User created successfully.", "유저가 생성되었습니다."],
    resignupDaysRemainError: [
      "You cannot re-signup now. Please try again after re-signup days.",
      "재가입 기간이 아닙니다. 재가입 제한기간이 지난 후 다시 시도해주세요.",
    ],
    invalidePhoneOrPhoneCodeError: [
      "Invalid phone or phone code. Please try again.",
      "유효하지 않은 휴대폰 번호 또는 인증번호입니다. 다시 시도해주세요.",
    ],
    expiredPhoneCodeError: ["Expired phone code. Please try again.", "만료된 인증번호입니다. 다시 시도해주세요."],
    emailSentSuccess: ["Email Sent", "이메일이 발송되었습니다."],
    emailCodeSentSuccess: ["Code sent to your email", "이메일로 인증번호를 보냈습니다."],
    verifyEmailTitle: ["Verify an email", "이메일 인증"],
    verifyEmailDesc: [
      "Prove an address to accept the invitations sent to it. Your sign-in ID stays the same.",
      "주소를 인증하면 그 주소로 온 초대를 수락할 수 있습니다. 로그인 아이디는 바뀌지 않습니다.",
    ],
    sendEmailCode: ["Send code", "인증번호 받기"],
    verifyEmailCodePlaceholder: ["Six-digit code from the mail", "메일로 받은 6자리 인증번호"],
    verifyEmailSubmit: ["Verify", "인증하기"],
    emailVerifiedSuccess: ["Email verified", "이메일을 인증했습니다."],
    verifiedEmailsTitle: ["Verified emails", "인증한 이메일"],
    signinEmail: ["Sign-in", "로그인 주소"],
    removeVerifiedEmail: ["Remove", "삭제"],
    removeVerifiedEmailConfirm: ["Remove {email}?", "{email} 주소를 삭제할까요?"],
    removeVerifiedEmailConfirmDesc: [
      "Invitations sent to this address will no longer be listed or accepted here. Invitations already linked to your account stay.",
      "이 주소로 온 초대는 더 이상 목록에 보이지 않고 수락할 수 없습니다. 이미 계정에 연결된 초대는 그대로 남습니다.",
    ],
    verifiedEmailRemovedSuccess: ["Email removed", "이메일을 삭제했습니다."],
    resendEmailCode: ["Resend code", "인증번호 다시받기"],
    resendCode: ["Resend code", "인증번호 다시받기"],
    getPhoneCode: ["Get a code", "인증번호 받기"],
    getStarted: ["Get started", "시작하기"],
    signupSubmit: ["Sign up", "가입하기"],
    namePlaceholder: ["Enter your name", "이름을 입력해주세요"],
    nameLength: ["Use 2 to 20 characters", "2자 이상 20자 이내로 입력해주세요."],
    nicknamePlaceholder: ["Enter a nickname", "닉네임을 입력해주세요"],
    nicknameLength: ["Use 2 to 20 characters", "2자 이상 20자 이내로 입력해주세요."],
    emailPlaceholder: ["Enter your email", "이메일을 입력해주세요"],
    invalidEmailFormat: ["That is not an email address", "이메일 형식이 아닙니다."],
    requestPhoneCode: ["Send code", "인증요청"],
    resendPhoneCode: ["Resend", "재요청"],
    verifyPhoneCode: ["Verify", "인증하기"],
    phoneVerified: ["Verified", "인증완료"],
    setNewPassword: ["Set password", "비밀번호 설정"],
    deleteLoading: ["Deleting...", "삭제중..."],
    deleteSuccess: ["Deleted", "삭제되었습니다."],
    leaveSuccess: ["Your account has been deleted.", "탈퇴되었습니다."],
    noUserWithPhoneError: [
      "No user with the phone number exists.",
      "해당 휴대폰 번호를 가진 사용자가 존재하지 않습니다.",
    ],
  });
