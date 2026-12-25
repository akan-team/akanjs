import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, ExternalLink } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 연락처 | Akan.js" : "Native: Contacts | Akan.js";
    const description =
      lang === "ko"
        ? "권한 없이 시스템 연락처 선택기로 사람을 고르고, 연락처를 추가하고, 주소록 전체를 읽는 방법."
        : "Let the user pick a contact without a permission, add one, and read the whole address book.";
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
      </>
    );
  })
  .render(() => {
    const { l } = usePage();
    const bulletList = "my-4 list-disc space-y-2 pl-5";

    const platformColumns = [
      { key: "ios", label: "iOS" },
      { key: "android", label: "Android" },
      { key: "web", label: l.trans({ en: "Browser", ko: "브라우저" }) },
      { key: "desktop", label: l.trans({ en: "Desktop", ko: "데스크톱" }) },
    ];
    const contactGroups = [
      {
        label: "contact-picker",
        rows: [
          {
            name: "pickContacts",
            desc: l.trans({
              en: "The system's picker. Of browsers, Chrome on Android has one.",
              ko: "시스템 선택기입니다. 브라우저 중에는 Android의 Chrome에 있습니다.",
            }),
            marks: { ios: true, android: true, web: true },
          },
          {
            name: "addContact",
            desc: l.trans({
              en: "A filled-in form on phones, a vCard file elsewhere.",
              ko: "폰에서는 채워진 입력 화면, 그 밖에서는 vCard 파일입니다.",
            }),
            marks: { ios: true, android: true, web: true, desktop: true },
          },
        ],
      },
      {
        label: "contacts",
        rows: [
          {
            name: "getContacts",
            desc: l.trans({
              en: "The whole address book, after a permission.",
              ko: "권한을 받은 뒤 읽는 주소록 전체입니다.",
            }),
            marks: { ios: true, android: true },
          },
        ],
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="pick-a-contact" title={l.trans({ en: "Pick A Contact", ko: "연락처 고르기" })}>
          <Docs.Title>{l.trans({ en: "Pick A Contact", ko: "연락처 고르기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    To invite, share with or pay someone, open the system's contact picker. The app asks for no
                    permission and sees only the people the user picks. Name the plugin in{" "}
                    <Link className="text-primary" href="/cheatsheet/mobile/setup#native-plugins">
                      native.plugins
                    </Link>
                    :
                  </span>
                ),
                ko: (
                  <span>
                    누군가를 초대하거나 누군가에게 공유·송금할 때는 시스템의 연락처 선택기를 엽니다. 앱은 권한을 묻지
                    않고, 사용자가 고른 사람만 봅니다. 플러그인은{" "}
                    <Link className="text-primary" href="/cheatsheet/mobile/setup#native-plugins">
                      native.plugins
                    </Link>
                    에 적습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  plugins: ["contact-picker"],
},`}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useContactPicker.tsx"
              code={`"use client";
import { contactPicker } from "akanjs/client/native/contact-picker";

export const useContactPicker = () => ({
  pick: async () => {
    if (!contactPicker.isSupported("pickContacts")) return null;
    const { contacts } = await contactPicker.pickContacts({ fields: ["name", "phones"], multiple: true });
    return contacts;
  },
  add: async (name: string, phone: string) => await contactPicker.addContact({ name, phones: [phone] }),
});`}
            />
            <Docs.Matrix
              type={l.trans({ en: "Method", ko: "메서드" })}
              columns={platformColumns}
              groups={contactGroups}
              markLabel={l.trans({ en: "Yes", ko: "지원" })}
              emptyLabel={l.trans({ en: "No", ko: "미지원" })}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Keep a field to type in.</strong> Desktops and most browsers have no picker, and{" "}
                      <code>isSupported</code> is false there. In a browser, open the picker from a click.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>직접 입력하는 칸도 두세요.</strong> 데스크톱과 대부분의 브라우저에는 선택기가 없고,
                      그곳에서는 <code>isSupported</code>가 false입니다. 브라우저에서는 클릭으로 선택기를 엽니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Closing the picker is an empty list,</strong> not an error.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>선택기를 닫으면 빈 목록이 옵니다.</strong> 오류가 아닙니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Android 10 to 16 gives one person with one value.</strong> It is a phone number or an
                      email address, whichever comes first in <code>fields</code>. Android 17 and iOS give everything
                      asked for, of several people.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Android 10~16은 한 사람의 값 하나만 줍니다.</strong> 전화번호와 이메일 중{" "}
                      <code>fields</code>에 먼저 적은 쪽입니다. Android 17과 iOS는 여러 사람의 요청한 값을 모두 줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Say "added" only for <code>saved</code>.
                      </strong>{" "}
                      Of the other results of <code>addContact</code>, only iOS tells <code>cancelled</code>. A browser
                      and a desktop always answer <code>unknown</code>, and Android often does, even when the user
                      saved.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>saved</code>일 때만 "추가했습니다"라고 알리세요.
                      </strong>{" "}
                      <code>addContact</code>의 다른 결과 중 <code>cancelled</code>는 iOS만 알려 줍니다. 브라우저와
                      데스크톱은 늘 <code>unknown</code>이고, Android도 사용자가 저장했을 때조차 <code>unknown</code>일
                      때가 많습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>
              {l.trans({ en: "Reading The Whole Address Book", ko: "주소록 전체 읽기" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    An app about the address book itself, such as a dialer or a backup, takes the <code>contacts</code>{" "}
                    permission and calls <code>contacts.getContacts()</code>. Names and phone numbers come by default,
                    email addresses with <code>{"projection: { emails: true }"}</code>.
                  </span>
                ),
                ko: (
                  <span>
                    전화 앱이나 백업처럼 주소록 자체를 다루는 앱은 <code>contacts</code> 권한을 적고{" "}
                    <code>contacts.getContacts()</code>를 부릅니다. 이름과 전화번호는 기본으로 오고, 이메일은{" "}
                    <code>{"projection: { emails: true }"}</code>로 받습니다.
                  </span>
                ),
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    That permission is <code>READ_CONTACTS</code> on Android, and Google Play asks why the picker is not
                    enough. From January 27, 2027 its rule is mandatory for every app that targets Android 17 or later.
                    An app that only invites, shares or pays should not request it.
                    <ExternalLink
                      href="https://support.google.com/googleplay/android-developer/answer/16935362"
                      label="Google Play: Contacts Permissions policy"
                    />
                  </span>
                ),
                ko: (
                  <span>
                    이 권한은 Android에서 <code>READ_CONTACTS</code>이며, Google Play는 왜 선택기로 부족한지 묻습니다.
                    2027년 1월 27일부터 Android 17 이상을 target으로 하는 모든 앱이 이 규칙을 지켜야 합니다.
                    초대·공유·송금만 하는 앱은 이 권한을 요청하지 말아야 합니다.
                    <ExternalLink
                      href="https://support.google.com/googleplay/android-developer/answer/16935362"
                      label="Google Play: Contacts Permissions policy"
                    />
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
