import { noArbitraryColor } from "./rules/noArbitraryColor";
import { noAsyncComponentInUi } from "./rules/noAsyncComponentInUi";
import { noAttributeColor } from "./rules/noAttributeColor";
import { noBangCommentInClient } from "./rules/noBangCommentInClient";
import { noClockInStoreState } from "./rules/noClockInStoreState";
import { noConditionalStHook } from "./rules/noConditionalStHook";
import { noConstructRawError } from "./rules/noConstructRawError";
import { noDaisyuiColorSlot } from "./rules/noDaisyuiColorSlot";
import { noDaisyuiLegacyClass } from "./rules/noDaisyuiLegacyClass";
import { noDeepInternalImport } from "./rules/noDeepInternalImport";
import { noDeprecatedLogLevel } from "./rules/noDeprecatedLogLevel";
import { noDocumentCookie } from "./rules/noDocumentCookie";
import { noDoubleBracePlaceholder } from "./rules/noDoubleBracePlaceholder";
import { noImportClientFunctions } from "./rules/noImportClientFunctions";
import { noImportClientInServer } from "./rules/noImportClientInServer";
import { noImportCommonErr } from "./rules/noImportCommonErr";
import { noImportExternalLibrary } from "./rules/noImportExternalLibrary";
import { noImportExternalLibraryInTest } from "./rules/noImportExternalLibraryInTest";
import { noImportServerInClient } from "./rules/noImportServerInClient";
import { noInitFetchInClient } from "./rules/noInitFetchInClient";
import { noInlineColor } from "./rules/noInlineColor";
import { noInterpolatedArbitraryClass } from "./rules/noInterpolatedArbitraryClass";
import { noJsPrivateClassMethod } from "./rules/noJsPrivateClassMethod";
import { noModelTypeInUtilZone } from "./rules/noModelTypeInUtilZone";
import { nonScalarPropsRestricted } from "./rules/nonScalarPropsRestricted";
import { noOversizedListLimit } from "./rules/noOversizedListLimit";
import { noRawPaletteClass } from "./rules/noRawPaletteClass";
import { noRedeclarePredefinedEndpoint } from "./rules/noRedeclarePredefinedEndpoint";
import { noReturnInStoreAction } from "./rules/noReturnInStoreAction";
import { noStaticInObjectLightModel } from "./rules/noStaticInObjectLightModel";
import { noThrowRawError } from "./rules/noThrowRawError";
import { noUnguardedEndpoint } from "./rules/noUnguardedEndpoint";
import { noUnpublishedFormSetter } from "./rules/noUnpublishedFormSetter";
import { noUseClientInServer } from "./rules/noUseClientInServer";
import { noWebOnlyApiOutsideWebkit } from "./rules/noWebOnlyApiOutsideWebkit";
import { noWebStorage } from "./rules/noWebStorage";

export const akanLintPlugin = {
  meta: { name: "akan" },
  rules: {
    "no-arbitrary-color": noArbitraryColor,
    "no-async-component-in-ui": noAsyncComponentInUi,
    "no-attribute-color": noAttributeColor,
    "no-bang-comment-in-client": noBangCommentInClient,
    "no-clock-in-store-state": noClockInStoreState,
    "no-conditional-st-hook": noConditionalStHook,
    "no-construct-raw-error": noConstructRawError,
    "no-daisyui-color-slot": noDaisyuiColorSlot,
    "no-daisyui-legacy-class": noDaisyuiLegacyClass,
    "no-deep-internal-import": noDeepInternalImport,
    "no-deprecated-log-level": noDeprecatedLogLevel,
    "no-document-cookie": noDocumentCookie,
    "no-double-brace-placeholder": noDoubleBracePlaceholder,
    "no-import-client-functions": noImportClientFunctions,
    "no-import-client-in-server": noImportClientInServer,
    "no-import-common-err": noImportCommonErr,
    "no-import-external-library": noImportExternalLibrary,
    "no-import-external-library-in-test": noImportExternalLibraryInTest,
    "no-import-server-in-client": noImportServerInClient,
    "no-init-fetch-in-client": noInitFetchInClient,
    "no-inline-color": noInlineColor,
    "no-interpolated-arbitrary-class": noInterpolatedArbitraryClass,
    "no-js-private-class-method": noJsPrivateClassMethod,
    "no-model-type-in-util-zone": noModelTypeInUtilZone,
    "no-oversized-list-limit": noOversizedListLimit,
    "no-raw-palette-class": noRawPaletteClass,
    "no-redeclare-predefined-endpoint": noRedeclarePredefinedEndpoint,
    "no-return-in-store-action": noReturnInStoreAction,
    "no-static-in-object-light-model": noStaticInObjectLightModel,
    "no-throw-raw-error": noThrowRawError,
    "no-unguarded-endpoint": noUnguardedEndpoint,
    "no-unpublished-form-setter": noUnpublishedFormSetter,
    "no-use-client-in-server": noUseClientInServer,
    "no-web-only-api-outside-webkit": noWebOnlyApiOutsideWebkit,
    "no-web-storage": noWebStorage,
    "non-scalar-props-restricted": nonScalarPropsRestricted,
  },
};

// `bun lint` reads a plugin from its module's default export.
export default akanLintPlugin;
