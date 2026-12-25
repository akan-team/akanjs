# akanjs/webkit

- Source: /references/akanjs/webkit
- Mirror: /llms/pages/references/akanjs/webkit.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- akanjs/webkit (#akanjs-webkit)
- lazy (#lazy)
- useDebounce (#useDebounce)
- useInterval (#useInterval)
- useThrottle (#useThrottle)
- useFetch / useFetchFn (#useFetch-useFetchFn)
- useCamera (#useCamera)
- useGeoLocation (#useGeoLocation)
- usePasskey (#usePasskey)
- usePushNotification (#usePushNotification)
- usePurchase (#usePurchase)
- useStoreReview (#useStoreReview)
- LoginForm (#LoginForm)

## Content

### akanjs/webkit

`akanjs/webkit` holds React hooks and helpers that run only in the browser or in the native app. Timers, lazy loading, promise state, device features and the CSR router state live here.

On This Page

Export

- lazy: Loads a component's code on demand. `ssr: false` skips server rendering.

- useDebounce: Runs a callback once, after the calls stop for a while.

- useInterval: Runs a callback on a fixed interval and stops on unmount.

- useThrottle: Runs a callback at once, then ignores calls for a while.

- useFetch, useFetchFn: Tells a client component whether a promise has resolved, and its value.

- useCamera, useGeoLocation: Camera and location through the native runtime's plugins, with a browser fallback and the permission prompts.

- useIncoming: The text, links and files other apps shared with this one, for the signed-in account.

- usePasskey: Makes and uses passkeys in the browser, for a sign-in your own server checks.

- usePushNotification: Not in this module: the push hook lives in `@libs/util/webkit`.

- usePurchase: In-app purchase on the native iap plugin, verified by your server. Imported from `akanjs/webkit/usePurchase`.

- useStoreReview: Asks for a review in the App Store's own sheet, and opens the app's store page.

- LoginForm: The argument of the shared store's `login` action.

Other Exports

- useBodyScrollLock(active): Locks `document.body` scrolling while `active`. Overlays share one count.

- useElementSize<T>(): `{ ref, width, height }` of the element `ref` is set on, from a `ResizeObserver`; `0` until measured.

- useMergedRef<T>(...refs): One callback ref from several, so two hooks share an element. Outside a component, `mergeRefs(...refs)`.

- useEscapeKey(active, onEscape, options?): Calls `onEscape` on Escape or an Android app's back button while `active` and the topmost open surface. `{ back: false }` leaves back to the page: for a hint that shows by itself, like a tooltip.

- usePageFocusEffect(effect, deps): Runs `effect` while the user is on this page and cleans it up when they leave. A page kept under the current one for a swipe back stays mounted, so a plain effect there keeps running.

- usePageLocation(): This page's `{ pathname, params, searchParams }`, as it was drawn. `st.use.searchParams()` moves at the press to the page still loading; an SSR page keeps its own query here until the next page draws, and follows a shallow `router.push` or `router.replace` at once.

- usePageActivity(): `"current" | "prev" | "pending" | "hidden"` — where this page stands in the CSR stack; always `current` outside one.

- useNavigationGuard(guard): Holds `router.addNavigationGuard(guard)` only while this page is current: a page kept under the next one stops asking.

- useVisualViewportFrame(): `{ keyboardHeight, height, offsetTop }` of the part of the page left visible while the keyboard is up.

- usePageTool, useScreenScope: Show a pager and on-screen items to the in-page agent. `Load.Units` and `Load.View` call them.

- createRobotPage, createSitemapPage: Build robots rules (`disallow: "/admin/"` by default) and a list of sitemap entries.

- bootCsr, replacePages: Start the CSR (mobile) bundle and swap its route modules in place during dev. The generated entry calls them.

- LoginAuth, ScreenScopeItem: Types: `"user" | "admin" | "public"`, and one on-screen item `{ id, label? }`.

**Call the hooks from a client file.** They are React hooks, so they need a file with `"use client"`. Put `lazy()` in the `ui/<Folder>/index_.tsx` boundary file.

**Push and speech come from the util library.** `usePushNotification` and `useSpeech` are imported from `@libs/util/webkit`, not from here.

Writing Your Own Hook

Where an app or lib puts its own browser-only hooks.

Lazy Loading

Which libraries and components to defer, with worked examples.

### lazy

`lazy` is React's `lazy` with Akan's server switch. With `ssr: false` it skips server rendering, which is what a map, chart or 3D library that touches `window` on import needs.

- ssr (boolean, default true): `false` skips server rendering: the server sends `loading`, and the chunk loads after mount.

- suspense (boolean, default false): Wraps the component in its own Suspense boundary, so only this spot waits for the chunk.

- loading (() => ReactNode): The placeholder. It shows only with `ssr: false` or `suspense: true`.

What Each Call Renders

Call

Server HTML

While the chunk loads

- No option — The component itself. — The nearest boundary, usually the whole route, shows its fallback.

- `suspense: true` — The component, sent after the shell in stream mode. — Only this spot shows `loading`; HTML the server drew stays until the code is in.

- `ssr: false` — Only `loading`, or nothing. — `loading` until the component mounts and its chunk arrives.

A globe that needs the browser, behind its lazy boundary file:

**apps/myapp/ui/Globe/index_.tsx**

```tsx
"use client";
import { Loading } from "akanjs/ui";
import { lazy } from "akanjs/webkit";

export const Globe = lazy(() => import("./Globe"), {
  ssr: false,
  loading: () => <Loading.Skeleton className="h-96" />,
});
```

**Keep the file pair.** `"use client"` and `lazy()` go in `index_.tsx`; the `index.tsx` beside it stays safe to import on the server. Merging the two breaks server rendering.

**The loaded file exports the component as default.** A loader may also return the component itself, such as a package's default export.

**Fetch it before it is drawn.** `Globe.preload()` loads the code, on hover for example. It never rejects: a failed load is tried again when the piece is drawn.

**Use `suspense: true` only for what opens later.** A modal body, a dropdown or an editor. On a page body it moves markup out of the shell that SEO snapshots and prerendering read.

**`Globe.preload()` fetches the code ahead.** Call it on hover or once the page is idle. A piece whose code is in is drawn at once, without a frame of `loading`. A failed fetch is tried again when the piece is drawn.

### useDebounce

`useDebounce` returns a callback that runs only after the calls stop. A search box that queries once the user stops typing is the usual case; an image editor or a costly field update uses it while the user drags or types.

- callback ((...args) => unknown): Runs once, with the arguments of the last call. The callback from the latest render is the one that runs.

  - required

- wait (number, default 100): Milliseconds to wait after the last call.

A search box that reloads a slice 300 ms after the last keystroke:

**apps/myapp/lib/product/Product.Util.tsx**

```tsx
"use client";
import { st } from "@apps/myapp/client";
import { Input } from "akanjs/ui";
import { useDebounce } from "akanjs/webkit";
import { useState } from "react";

interface SearchProps {
  className?: string;
  shopId: string;
}
export const Search = ({ className, shopId }: SearchProps) => {
  const [text, setText] = useState("");
  const search = useDebounce((query: string) => {
    void st.do.setQueryArgsOfProductInShop(shopId, query);
  }, 300);
  return (
    <Input
      className={className}
      value={text}
      onChange={(value) => {
        setText(value);
        search(value);
      }}
    />
  );
};
```

**It takes no dependency list.** The callback from the latest render runs, so it sees the current `shopId`.

**The wait comes second, as in `useThrottle`.** `useThrottle` takes a dependency list third; this hook takes none.

### useInterval

`useInterval` runs a callback every `delay` ms and clears the timer on unmount. A turn is left out while the promise of the last one is pending. Use it to poll a dashboard, a game state or a build log.

- callback (() => void | Promise<void>): Runs on every tick. The callback from the latest render is the one that runs.

  - required

- delay (number): Milliseconds between ticks. Changing it restarts the timer.

A Zone that refreshes its order list every 3 seconds:

**apps/myapp/lib/order/Order.Zone.tsx**

```tsx
"use client";
import { cnst, Order, st } from "@apps/myapp/client";
import type { ClientInit } from "akanjs/fetch";
import { Load } from "akanjs/ui";
import { useInterval } from "akanjs/webkit";

interface BoardProps {
  className?: string;
  init: ClientInit<"order", cnst.LightOrder>;
}
export const Board = ({ className, init }: BoardProps) => {
  useInterval(() => st.do.refreshOrderInShop(), 3000);
  return (
    <Load.Units
      className={className}
      init={init}
      renderItem={(order: cnst.LightOrder) => (
        <Order.Unit.Card key={order.id} order={order} />
      )}
    />
  );
};
```

**A new callback each render is fine.** The timer keeps running and picks up the latest callback; only a new `delay` restarts it.

**Ticks do not wait for each other.** An async callback that takes longer than `delay` overlaps with the next tick.

**For changes as they happen, declare a `.live()` slice.** Polling only reloads on a timer; a live slice sends each change to its subscribers.

### useThrottle

`useThrottle` returns a callback that runs at once, then drops calls until `delay` ms pass. Use it for scroll, pointer, resize and drag handlers that fire too often.

- func ((...args) => unknown): Runs at once on the first call of each window.

  - required

- delay (number, default 200): Milliseconds during which later calls are dropped.

- deps (unknown[], default []): Extra dependencies. `func` and `delay` are already included.

Compared With useDebounce

Call

When it runs

- useDebounce(callback, wait = 100) — Once, after the calls stop for `wait` ms, or at unmount if a call is still waiting.

- useThrottle(func, delay = 200, deps = []) — At once, then drops calls for `delay` ms.

A drag pad that updates its dot at most every 100 ms:

**apps/myapp/ui/DragPad.tsx**

```tsx
"use client";
import { cn } from "akanjs/client";
import { useThrottle } from "akanjs/webkit";
import { useState } from "react";

interface DragPadProps {
  className?: string;
}
export const DragPad = ({ className }: DragPadProps) => {
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const onMove = useThrottle((x: number, y: number) => {
    setPosition({ x, y });
  }, 100);
  return (
    <div
      className={cn("relative h-64", className)}
      onPointerMove={(e) => onMove(e.nativeEvent.offsetX, e.nativeEvent.offsetY)}
    >
      <span
        className="absolute size-3 rounded-full bg-primary"
        style={{ left: position.x, top: position.y }}
      />
    </div>
  );
};
```

**The first call always runs.** Calls inside the window are dropped, not queued, so the last position of a fast drag may be skipped.

**Need the final value? Use `useDebounce`.** It runs once with the arguments of the last call.

### useFetch / useFetchFn

These hooks turn a promise into `{ fulfilled, value }` inside a client component. Use them for a value that exists only in the browser, or when client code needs the value itself, not just to draw it.

- useFetch(promiseOrValue, { onError }): Follows the promise handed on each render; a plain value comes back at once, `fulfilled: true`.

- useFetchFn(factory, deps = [], { onError }): Calls `factory` inside `useMemo`, so a new request starts only when `deps` change.

Result And Option

- fulfilled (boolean): `true` once the current promise resolves; a rejected or newly handed one reads `false`.

- value (T | null): The current promise's resolved value, `null` until it resolves.

- onError ((err: string) => void): Option. Called with `"Error: <message>"` when the promise rejects.

The storage quota exists only in the browser, so this component is loaded through `lazy(…, { ssr: false })`:

**apps/myapp/ui/StorageUsage/StorageUsage.tsx**

```tsx
"use client";
import { Loading } from "akanjs/ui";
import { useFetchFn } from "akanjs/webkit";

interface StorageUsageProps {
  className?: string;
}
const StorageUsage = ({ className }: StorageUsageProps) => {
  const { fulfilled, value } = useFetchFn(() => navigator.storage.estimate());
  return fulfilled ? (
    <progress className={className} max={value?.quota} value={value?.usage} />
  ) : (
    <Loading.Spin />
  );
};

export default StorageUsage;
```

**To draw a promise, reach for `<Load.Stream of={promise}>` first.** It streams real markup from the server, while `useFetch` waits in an effect and ships only the fallback in the first HTML.

**Do not call `fetch.*` on mount.** Load server data in the route and hand it down as a prop or an unawaited promise.

**The factory runs during render, on the server too.** A client component still renders once on the server, where `navigator.storage` is missing, so a browser-only call needs the `ssr: false` boundary shown above.

**It follows the promise handed on each render.** A new promise, or new `deps` on `useFetchFn`, resets the result to `fulfilled: false` until it resolves, and a result from an older promise is dropped.

**Never create the promise inline in render.** `useFetch(navigator.storage.estimate())` makes a new promise on every render, and each result renders again, so the request repeats in a loop. Pass a stable promise, such as a prop or a ref, or use `useFetchFn(factory, deps)`, which recreates it only when `deps` change.

### useCamera

`useCamera` takes a photo or picks one from the library through the native runtime's camera plugin; in a browser it picks from files. A denial returns `undefined` without opening the settings, as App Store review requires; only a camera denied before the tap gets a notice whose button opens them.

Returns

- getPhoto(src = "prompt"): Takes or picks one photo as `{ dataUrl }`, an upright JPEG. `"prompt"` shows a camera-or-library sheet in the native app; cancel or a denied permission returns `undefined`.

- pickImage({ limit }): Picks several images from the library, each as `{ dataUrl }`.

- restored: `{ call, photos }` of a call Android ended the app behind, else `null`.

- permissions: `{ camera }`. Read on mount in the native app, `"prompt"` until then.

- checkPermission(): Asks for the camera and returns the state.

Option

- promptLabels ({ header?, photo?, picture?, cancel? }, default {}): Text of the native picker sheet. A missing one comes from the `base` dictionary.

- restoreKey (string | null, default the page): Names this camera's calls for `restored`. `null` keeps nothing.

A button that takes a photo and previews it:

**apps/myapp/ui/TakePhoto.tsx**

```tsx
"use client";
import { usePage } from "@apps/myapp/client";
import { buttonRecipe } from "akanjs/ui";
import { useCamera } from "akanjs/webkit";
import { useState } from "react";

interface TakePhotoProps {
  className?: string;
}
export const TakePhoto = ({ className }: TakePhotoProps) => {
  const { l } = usePage();
  const { getPhoto } = useCamera();
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <div className={className}>
      <button
        type="button"
        className={buttonRecipe()}
        onClick={async () => {
          const photo = await getPhoto("camera");
          setPreview(photo?.dataUrl ?? null);
        }}
      >
        {l("base.cameraPromptPicture")}
      </button>
      {preview ? <img src={preview} alt="" /> : null}
    </div>
  );
};
```

**Declare the permission.** `"camera"` in `native.permissions` adds the camera plugin and its usage texts. There is no package to install.

**Android may end the app behind the camera.** It then opens again without the waiting call, and the photo arrives as `restored`: use it in an effect. `Upload.Image` does. It goes to the person who took it, on the page the app opens at, when that page has one camera. The files of `useFilePicker` come the same way.

**Name each of two cameras, and one in a modal.** Give it a `restoreKey` that holds the id of what is edited, such as `cover:POST_ID`. Without a hook, `camera.takeRestored` hands out what `takePhoto` left under a name, and `filePicker.takeRestored` the files of `pickFiles` and `pickDirectory`.

**The browser picks from files.** Outside the native app every source becomes the library, so the same call works on the web without a check of your own.

**The photo is read once.** The runtime hands over a file reference, and the hook turns it into a data URL and releases it, so there is nothing to clean up.

Native Plugins

Native permissions, and the plugins they add.

### useGeoLocation

`useGeoLocation` reads the current position through the native runtime's geolocation plugin, and through `navigator.geolocation` in a browser. A denied permission returns `undefined` and leaves the user where they are.

- getPosition({ enableHighAccuracy }): Returns a `Position`, or `undefined` when the permission is denied.

- checkPermission(): Requests permission and returns `{ location, precise }`.

An app hook that finds where to center a map:

**apps/myapp/webkit/useMapCenter.tsx**

```tsx
"use client";
import { useGeoLocation } from "akanjs/webkit";

export const useMapCenter = () => {
  const { getPosition } = useGeoLocation();
  const getCenter = async () => {
    const position = await getPosition();
    if (!position) return null;
    return { lat: position.latitude, lng: position.longitude };
  };
  return { getCenter };
};
```

**Check for `undefined`.** It means the permission was denied and the settings screen is already open.

**The position is flat.** `latitude`, `longitude`, `accuracy`, `altitude`, `heading`, `speed` and `timestamp` sit on the value itself, not under `coords`.

**`precise` says whether the fix is exact.** `false` means the user granted approximate location only; the web answers `null`.

**Declare the permission.** `"location"` in `native.permissions` adds the geolocation plugin and its usage texts.

### usePasskey

The browser's half of a passkey. `create` and `get` take the options your server made and resolve to the answer it checks, or to `null` when the person closed the sheet. With the shared library, `Passkey.Zone.Signin` and `Passkey.Zone.Self` do both halves: Passkeys.

- isSupported: `true` once the page runs in a browser that knows passkeys, over https or on localhost. Never in a native app.

- create(options): Makes a passkey. Throws `passkeyHeldHere` when the device already holds one of the account's.

- get(options, { autofill }): `autofill: true` waits under a field marked `autocomplete="username webauthn"` instead of opening a sheet.

### usePushNotification

Push lives in `@libs/util/webkit`, not `akanjs/webkit`. In a native shell the hook calls the runtime's push plugin (APNs on iOS, FCM on Android); in a browser it calls Firebase. Either way it hands back one `PushToken` shape.

- register(): Asks for permission, then returns a `PushToken`, or `undefined` when refused or unsupported.

- enable(): Does the same and says why it failed: `{ pushToken }`, or `{ failure }` such as `denied` or `needsHomeScreen`.

- getToken(): Returns the token without asking. Registering shows no prompt, so check the permission first.

- getPermission(), requestPermission(): Read the permission state, or show the prompt and return the answer.

- isSupported(): Tells whether push can work in this runtime.

- onTokenChange(listener): Hands each token a native shell rotates to the listener. Returns the unsubscribe.

- initClickBridge(): Routes the browser's notification clicks. The hook runs it on mount; native taps need nothing.

Registering from a button, because `register()` may show a permission prompt:

**apps/myapp/ui/EnablePush.tsx**

```tsx
"use client";
import { st } from "@apps/myapp/client";
import { type PushToken, usePushNotification } from "@libs/util/webkit";
import { buttonRecipe } from "akanjs/ui";
import type { ReactNode } from "react";

interface EnablePushProps {
  className?: string;
  children: ReactNode;
}
export const EnablePush = ({ className, children }: EnablePushProps) => {
  const push = usePushNotification();
  return (
    <button
      type="button"
      className={buttonRecipe({ variant: "primary" }, className)}
      onClick={async () => {
        const pushToken: PushToken | undefined = await push.register();
        if (pushToken) await st.do.registerPushToken(pushToken);
      }}
    >
      {children}
    </button>
  );
};
```

**A `PushToken` is the address of one install.** It holds `token`, `platform` (`web` | `ios` | `android`), `provider` (`apns` | `fcm`) and `deviceId`, the installation id kept in the app's storage.

**A tap opens the push's `url`.** In a native shell the framework routes it from boot, the launching tap included; only a path inside the app is followed.

**`registerPushToken` comes with `libs/shared`.** Its notification store keeps the token on the signed-in user; `Notification.Zone.Initialize` keeps it current.

Client Registration

The full register flow, and where the token is stored.

Web Push

The Firebase settings `register()` needs in the browser.

### usePurchase

`usePurchase` sells in-app products through the native runtime's iap plugin: StoreKit 2 on iOS, Play Billing on Android. Your server verifies every transaction before the app credits it, and a browser sells nothing.

Options

- platform ("ios" | "android" | "all"): The stores the app sells in. A native shell on another platform shows no products.

  - required

- productInfo ({ id, type: "consumable" | "nonConsumable" | "subscription" }[]): The store product ids and what each one is. A product not listed is finished without being consumed.

- verify ((data, transaction) => Promise<unknown>): Asks your server. `null`, `undefined` or `false` refuses; anything else reaches the callback as `verified`.

- url (string): In place of `verify`: the origin of a server that answers `POST <url>/billing/verifyBilling`.

- accountId (string | null): Whose purchase it is, such as `self.id`. The store signs it into the receipt for your server to compare.

- onPay ((transaction, verified) => void | Promise<void>): Credits a consumable or non-consumable. `verified` is the server's JSON answer.

- onSubscribe ((transaction, verified) => void | Promise<void>): The same, for a subscription.

- products: The store's `IapProduct`s for `productInfo`: title, `displayPrice`, price, currency and offers.

- isLoading: `true` until the products and the unfinished transactions are loaded.

- purchaseProduct(product, { offerToken?, replaces? }): Opens the store sheet and answers `"purchased"`, `"pending"`, `"cancelled"` or `"unverified"`.

- restorePurchases(): Returns what the person owns now, finishing an Android purchase still unacknowledged on the way.

A buy button that credits coins once the server has accepted the purchase:

**apps/myapp/ui/BuyCoins.tsx**

```tsx
"use client";
import { st } from "@apps/myapp/client";
import { buttonRecipe } from "akanjs/ui";
import { usePurchase } from "akanjs/webkit/usePurchase";

interface BuyCoinsProps {
  className?: string;
}
export const BuyCoins = ({ className }: BuyCoinsProps) => {
  const { products, purchaseProduct } = usePurchase({
    platform: "all",
    productInfo: [{ id: "coins_100", type: "consumable" }],
    url: "https://billing.myapp.com",
    onPay: async () => {
      await st.do.refreshWallet();
    },
  });
  const [coins] = products;
  if (!coins) return null;
  return (
    <button
      type="button"
      className={buttonRecipe({ variant: "primary" }, className)}
      onClick={() => void purchaseProduct(coins)}
    >
      {coins.title} · {coins.displayPrice}
    </button>
  );
};
```

**Add the plugin to the native app.** The iap plugin is not a permission: name it with `native: { plugins: ["iap"] }` in `akan.config.ts`.

**`data` is `{ platform, packageName, productId, receipt, transactionId }`.** On iOS `receipt` is the transaction's signed JWS, on Android the purchase token. `verify` gets it as it is, and the server at `url` as `{ data }`: any 2xx accepts it, and its JSON is `verified`.

**Finished only once it is credited.** A transaction is finished after the server accepted it and your callback resolved. A refusal or a throw leaves it unfinished, and the store hands it over again: iOS at the next launch, while Google refunds an unacknowledged purchase after three days.

**Leftovers settle at mount.** The hook loads the unfinished transactions and listens for later ones (Ask to Buy, a pending payment), and one transaction is credited once even when it arrives twice.

In-App Purchase

Checking a purchase on your server and giving it out once.

Change a plan

A subscriber who buys another plan names the subscription it replaces, here or in `iap.purchase`. Without `replaces`, Google Play runs both and charges for both. On iOS a subscription group replaces by itself, so `mode` changes nothing there, and a plan of another group is refused with `INVALID_ARGS`.

**apps/myapp/ui/ChangePlan.tsx**

```tsx
const { iap } = await import("akanjs/client/native/iap");
const { transactions } = await iap.getEntitlements();
const current = transactions.find(({ productId }) => productId === "pro_monthly");
await purchaseProduct("pro_yearly", {
  replaces: current && { transactionId: current.id, mode: "chargeDifference" },
});
```

- "creditTime": Starts now. The money left on the old plan becomes time on the new one. The default.

- "chargeDifference": Starts now and charges the difference until the same renewal date. Upgrades only.

- "chargeFullPrice": Starts now and charges the whole price; what was left is added as time.

- "chargeAtRenewal": Starts now; the new price is charged from the next renewal.

- "startAtRenewal": Starts at the next renewal, the usual downgrade. Until then the purchase carries the old product id.

**The old purchase ends on your server.** Google's answer for the new token names the old one as `linkedPurchaseToken`: stop honouring it, or one person holds two plans.

**An app from an older store build refuses.** The call throws `UNSUPPORTED` and sells nothing. Ask `iap.isSupported("changePlan")` first, and send those people to `iap.manageSubscriptions()`.

### useStoreReview

`useStoreReview` asks for a review without leaving the app, in the sheet iOS draws. Elsewhere `askForReview` answers `{ asked: false }` and does nothing, so a shared page may call it anywhere.

Options

- appStoreId (string): The number in the app's App Store address, for the store page on iOS and macOS.

- ask (() => Promise<unknown>): Shows the sheet on Android, from a plugin of your own with Google's review library.

- askForReview({ minDays? }): Asks once per app version and at most every 122 days, and answers `{ asked }`. `minDays: 0` always asks.

- openStorePage(): Opens the App Store's page for writing a review, or the app's Google Play page. Answers `{ opened }`.

- canOpenStorePage: `false` in a browser, on Windows and Linux, and on Apple devices without `appStoreId`: hide the button.

A finished order asks for a review, and the settings page keeps a button to the store:

**apps/myapp/ui/Review.tsx**

```tsx
"use client";
import { buttonRecipe } from "akanjs/ui";
import { useStoreReview } from "akanjs/webkit";
import { useEffect } from "react";

export const AskAfterOrder = () => {
  const { askForReview } = useStoreReview();
  useEffect(() => {
    void askForReview();
  }, []);
  return null;
};

interface RateButtonProps {
  className?: string;
}
export const RateButton = ({ className }: RateButtonProps) => {
  const { canOpenStorePage, openStorePage } = useStoreReview({ appStoreId: "1234567890" });
  if (!canOpenStorePage) return null;
  return (
    <button
      type="button"
      className={buttonRecipe({ variant: "secondary" }, className)}
      onClick={() => void openStorePage()}
    >
      Rate us
    </button>
  );
};
```

**Add the plugin to the native app.** Name it with `native: { plugins: ["store-review"] }` in `akan.config.ts`. The store page needs no plugin.

**Never ask from a button.** Apple shows the sheet at most three times in 365 days, so a tap may do nothing. Ask when something went well, and give a button `openStorePage`.

**`asked` is not a review.** No store tells whether the sheet was shown or what came of it. A development build always shows it, TestFlight never does.

**No question before, no reward after.** Google forbids asking "Do you like the app?" first and drawing over its sheet, Apple forbids a review prompt of your own, and both forbid paying for reviews.

### LoginForm

`LoginForm` is what the shared store's `login` action takes. It says which account to load after sign-in, and where to send the user on success or failure.

- auth ("user" | "admin" | "public"): `"admin"` loads the admin account. Any other value loads the user with `getSelf`.

  - required

- redirect (string): Where `router.push` goes after the account loads.

- unauthorize (string): Where to go when loading the account fails.

- jwt (string | null): A token saved with `setAuth` before anything loads, for example right after sign-in.

A button that loads the signed-in user, then lands on the home page or goes back to sign-in:

**apps/myapp/ui/Continue.tsx**

```tsx
"use client";
import { st, usePage } from "@apps/myapp/client";
import { buttonRecipe } from "akanjs/ui";
import type { LoginForm } from "akanjs/webkit";

const homeLogin: LoginForm = {
  auth: "user",
  redirect: "/",
  unauthorize: "/signin",
};

interface ContinueProps {
  className?: string;
}
export const Continue = ({ className }: ContinueProps) => {
  const { l } = usePage();
  return (
    <button
      className={buttonRecipe({}, className)}
      onClick={() => void st.do.login(homeLogin)}
      type="button"
    >
      {l.trans({ en: "Continue", ko: "계속하기" })}
    </button>
  );
};
```

**Pass `jwt` right after a sign-in call.** The admin store does this: it signs in, then calls `login` with `{ auth: "admin", jwt, redirect }`.

**`"public"` loads the same way as `"user"` today.** Only `"admin"` takes a different path.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

