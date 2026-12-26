import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as fileSpec from "@libs/shared/lib/file/file.signal.spec";
import { photoTakenAt } from "@libs/util/srvkit/photoPlace.spec";
import { dayjs, getServerOrigin } from "akanjs/base";
import { DictionaryLookup } from "akanjs/dictionary";
import { McpDocument, type SerializedSignal } from "akanjs/signal";
import { configureSignalTest, getLiveService, getOrSetupSignalTestFetch, until } from "akanjs/test";

import type * as cnst from "../cnst";
import type * as db from "../db";
import type { AdminAgent, UserAgent } from "../user/user.signal.spec";
import * as userSpec from "../user/user.signal.spec";
import type { fetch as sharedFetch } from "../useServer";
import type { FileService } from "./file.service";

type SharedFetch = typeof sharedFetch;

configureSignalTest({ storage: "tempFile" });

describe("File Signal", () => {
  let adminAgent: AdminAgent;
  beforeAll(async () => {
    adminAgent = await adminSpec.getAdminAgentWithInitialize();
  });

  describe("File Service", () => {
    let file: cnst.LightFile;

    it("can upload file", async () => {
      [file] = await fileSpec.getActiveFiles(1, adminAgent.fetch);
      expect(file.status).toBe("active");
      expect(file.url.length).toBeGreaterThan(0);
    });
    // it("Get Json from URI", async () => {
    //   const uri = "https://api.dogesound.club/mate/7606";
    //   const data = await fileService.getJsonFromUri(uri);
    //   expect(data).toHaveProperty("image");
    //   expect(data).toHaveProperty("attributes");
    // });
    // it("Get Encoded Json from URI", async () => {
    //   const uri =
    //     "data:application/json;base64,eyJ0b2tlbklkIjoxLCJuYW1lIjoiIzEgRGVuaXNlIEJhcnJldHQiLCJleHRlcm5hbF91cmwiOiJodHRwczovL2RvZ2Vzb3VuZC5jbHViLyIsImRlc2NyaXB0aW9uIjoiQmlhc2VkIE1hdGUgQ3ljbGUgU2hvcCwgd2Ugc2VsbCBiaWtlcyBhbmQgdGltZS4iLCJhdHRyaWJ1dGVzIjpbeyJ0cmFpdF90eXBlIjoiTGV2ZWwiLCJ2YWx1ZSI6MX0seyJ0cmFpdF90eXBlIjoiQmFja2dyb3VuZCIsInZhbHVlIjoiWWVsbG93In0seyJ0cmFpdF90eXBlIjoiQm9keSIsInZhbHVlIjoiU3VuZmxvd2VyIn0seyJ0cmFpdF90eXBlIjoiRXllcyIsInZhbHVlIjoiTm9uZSJ9LHsidHJhaXRfdHlwZSI6IkZhY2UgRGV0YWlsIiwidmFsdWUiOiJOb25lIn0seyJ0cmFpdF90eXBlIjoiSGFpciBCYW5kIiwidmFsdWUiOiJOb25lIn0seyJ0cmFpdF90eXBlIjoiSGFpciBjb2xvciIsInZhbHVlIjoiTm9uZSJ9LHsidHJhaXRfdHlwZSI6Ik1vdXRoIiwidmFsdWUiOiJOb25lIn0seyJ0cmFpdF90eXBlIjoiRWFycmluZyIsInZhbHVlIjoiTm9uZSJ9LHsidHJhaXRfdHlwZSI6IkhhdCIsInZhbHVlIjoiTm9uZSJ9LHsidHJhaXRfdHlwZSI6IkdsYXNzZXMiLCJ2YWx1ZSI6Ik5vbmUifSx7InRyYWl0X3R5cGUiOiJDbG90aGVzIiwidmFsdWUiOiJSZWQtTGVhdGhlci1KYWNrZXQifSx7InRyYWl0X3R5cGUiOiJJdGVtIiwidmFsdWUiOiJOb25lIn0seyJ0cmFpdF90eXBlIjoiTmVja2xhY2UiLCJ2YWx1ZSI6Ik5vbmUifSx7InRyYWl0X3R5cGUiOiJMYXN0IE5hbWUiLCJ2YWx1ZSI6IkJhcnJldHQifV0sImltYWdlIjoiZGF0YTppbWFnZS9zdmcreG1sO2Jhc2U2NCxQSE4yWnlCd2NtVnpaWEoyWlVGemNHVmpkRkpoZEdsdlBTSjRUV2x1V1UxcGJpQnRaV1YwSWlCMmFXVjNRbTk0UFNJd0lEQWdNalFnTWpRaUlIaHRiRzV6UFNKb2RIUndPaTh2ZDNkM0xuY3pMbTl5Wnk4eU1EQXdMM04yWnlJK1BIQmhkR2dnWkQwaVRURTRJRGxvTVhZeGFERjJNV2d0TVhZeGFERjJNbWd0TVhZeWFDMHlkakZvTFRGMkxURm9MVEYyTVdndE1YWXhhREoyTVdneWRqRm9NWFl4YURGMk1XZ3hkak5vTkZZd1NEQjJNalZvTkhZdE0yZ3hkaTB4YURGMkxURm9NWFl0TVdneWRpMHhhREoyTFRKb0xURjJNVWc1ZGkweVNEaDJMVEZJTjNZdE1XZ3hkaTB4U0RkMkxURm9NVlk1YURGV09FZzRWamRvTWxZMWFERjJNV2d5VmpSb01YWXhhREpXTkdneGRqSm9NVnB0TVNBd1ZqaG9NWFl4V2swNUlEUm9NWFl4U0RsYUlpQnpkSGxzWlQwaVptbHNiRG9qWmpaak9UUTJJaTgrUEhCaGRHZ2daRDBpVFRnZ01URjJNV2d4ZGkweFdtMHhJREpJT0hZeGFERmFiVEVnTW5ZdE1VZzVkakZhYlRrdE1YWXRNV2d0TVhZeFdpSWdjM1I1YkdVOUltWnBiR3c2STJZMll6azBOaUl2UGp4d1lYUm9JR1E5SWswMElESTFhREYyTFROSU5GcHRNUzB6YURGMkxURklOVnB0TVMweGFERjJMVEZJTmxwdE5TMHpTRGwyTVVnM2RqRm9Nbll5YURGMkxUSm9NVnB0TFRJZ05uWXRNVWczZGpGYUlpQnpkSGxzWlQwaVptbHNiRG9qWW1Nd01EQXdJaTgrUEhCaGRHZ2daRDBpVFRFeElESXdkakpvTFRGMk1XZ3hkakpvTVhZdE5WcHRNeUF6YURGMkxURm9MVEYyTFRKb0xURjJOV2d4V2lJZ2MzUjViR1U5SW1acGJHdzZJMkpqTURBd01DSXZQanh3WVhSb0lHUTlJazB4TkNBeU1HZ3hkakpvTVhZdE1tZ3lkaTB4YUMweWRpMHhhQzB5V20wMElEUjJMVEZvTFRKMk1WcHRNQzB6YURGMkxURm9MVEZhYlRJZ01YWXRNV2d0TVhZeFdtMHdJRE5vTVhZdE0yZ3RNVm9pSUhOMGVXeGxQU0ptYVd4c09pTmlZekF3TURBaUx6NDhjR0YwYUNCa1BTSk5OU0F5TldneGRpMHpTRFZhYlRJdE5FZzJkakZvTVZwdE1DQXdhREoyTFRGSU4xcHRNQ0F6ZGpGb01uWXRNVnB0TXkweWFERjJMVEpvTFRGYWJUVXRNbWd0TVhZeWFERmFiVE1nTUdndE1uWXhhREphYlRBZ05YWXRNV2d0TW5ZeFdtMHhMVFJvTFRGMk1XZ3hXbTB3SURSb01YWXRNMmd0TVZvaUlITjBlV3hsUFNKbWFXeHNPaU5sTlRBeU1ESWlMejQ4Y0dGMGFDQmtQU0pOTnlBeU5YWXRNbWd5ZGpKb01uWXRNbWd0TVhZdE1VZzVkaTB4U0RkMk1VZzJkak5hYlRrdE0yZ3RNWFl4YUMweGRqSm9Nbll0TW1neWRqSm9NWFl0TTJndE1YWXRNV2d0TWxvaUlITjBlV3hsUFNKbWFXeHNPbkpsWkNJdlBqeHdZWFJvSUdROUlrMDNJREV4ZGpGb01YWXRNVnB0TXkwelZqZElPWFl4V20wd0lETjJMVEZJT1hZeFdtMHlJRE4yTFRGSU9YWXhXbTB0TWlBeWRpMHhTRGwyTVZwdE1TMHhNRlkxYUMweGRqRmFiVEVnTTFZNGFDMHlkakZhYlMweExUSm9NVlkyYUMweFdtMHdJRGwyTVdneGRpMHhXbTB5SURCMkxUSm9MVEYyTWxwdE1TMHhkakZvTVhZdE1WcHRNaTA1YURGV05XZ3RNbll6YURGYWJUSWdPSFl0TVdndE1uWXhXbTB4TFRWb0xUSjJNV2d5V20wdE1TQTFkakZvTVhZdE1WcHRNaTAyYUMweGRqRm9NVm9pSUhOMGVXeGxQU0ptYVd4c09pTmxOV0V6TUdZaUx6NDhjR0YwYUNCa1BTSk5OeUF4TTNZeGFERjJMVEZhYlRrZ01uWXhhREYyTFRGYUlpQnpkSGxzWlQwaVptbHNiRG9qWkdZNVpURXdJaTgrUEhCaGRHZ2daRDBpVFRnZ04zWXhhREZXTjFwdE1TQTBkaTB4U0RoMk1WcHRNQzB5YURGV09FZzVXbTB5SUROMkxURklPWFl4V20wdE1pQTFhREYyTFRGSU9WcHRNaTA0YUMweGRqRm9NVnB0TFRFZ04yZ3hkaTB5YUMweFdtMHlMVGhvTVZZM2FERldOR2d0TVhZeWFDMHhXbTB4SURob01YWXRNV2d0TVZwdE1TQXhhREYyTFRGb0xURmFiVEl0TTJndE1YWXlhREZhYlRFdE5sWTNhREZXTm1ndE1uWXlXbTB0TVNBNGRqRm9NWFl0TVZwdE15MDFhQzB5ZGpGb01scHRMVElnTTNZeGFERjJMVEZhYlRNdE1YWXRNV2d0TVhZeFdpSWdjM1I1YkdVOUltWnBiR3c2STJVMFpHWTBOeUl2UGp4d1lYUm9JR1E5SWswNElEbDJNV2d5VmpsYWJUTWdOSFl0TVVnNGRqRmFiUzB4TFRkMk1tZ3lWamRvTFRGV05scHRNQ0EwZGpGb01YWXRNVnB0TVNBMGRqSm9NWFl0TWxwdE15MDNhQzB4ZGpGb01sWTFhQzB4V20wMElESldOMmd0TVhZeGFDMHhkakZhYlMweElEWjJMVEZvTFRGMk1WcHRNeTAxYUMwemRqRm9NMXB0TFRFZ01tZ3RNbll4YURKYWJTMHhJRE5vTFRGMk1XZ3hXaUlnYzNSNWJHVTlJbVpwYkd3NkkyUXpOekV3WlNJdlBqeHdZWFJvSUdROUlrMDVJREUxZGkweFNEaDJNVnB0T1NBd2RqRm9NWFl0TVZvaUlITjBlV3hsUFNKbWFXeHNPaU5rWldRM05EVWlMejQ4Y0dGMGFDQmtQU0pOT1NBMWFERldORWc1V2lJZ2MzUjViR1U5SW1acGJHdzZJMlJtT1dRd1ppSXZQanh3WVhSb0lHUTlJazB4TWlBNWFDMHhkalJvTVZwdE1DMHhkakZvTkZZNFdtMHhJRFoyTFRGb0xURjJNVnB0TWlBd2FDMHlkakZvTWxwdE1TQXdkaTB4YUMweGRqRmFiVEF0TVdneFZqbG9MVEZhSWlCemRIbHNaVDBpWm1sc2JEb2pOVE15TURCaUlpOCtQSEJoZEdnZ1pEMGlUVEV5SURFM2FDMHhkak5vTVZwdE1TMHhkalJvTVhZdE5Gb2lJSE4wZVd4bFBTSm1hV3hzT2lNd1l6QmpNR01pTHo0OGNHRjBhQ0JrUFNKTk1UTWdPV2d0TVhZeGFERmFiUzB4SURKMk1XZ3hkaTB4V20weUxURm9MVEYyTVdneFdtMHRNU0F6YURGMkxURm9MVEZhYlRJdE5HZ3RNWFl4YURGYWJTMHhJREoyTVdneGRpMHhXbTB4SURKb0xURjJNV2d4V20wd0xUSm9NWFl0TVdndE1WcHRNQ0F4ZGpGb01YWXRNVm9pSUhOMGVXeGxQU0ptYVd4c09pTTRZalUwTVRBaUx6NDhjR0YwYUNCa1BTSk5NVE1nTVRGMkxURm9MVEYyTVZwdExURWdNWFl4YURGMkxURmFiVEl0TTJndE1YWXhhREZhYlRBZ00zWXRNV2d0TVhZeFdtMHRNU0F5YURGMkxURm9MVEZhYlRFdE5IWXhhREYyTFRGYWJUQWdNMmd4ZGkweGFDMHhXbTB4TFRSMk1XZ3hWamxhYlRFZ00zWXRNV2d0TVhZeFdpSWdjM1I1YkdVOUltWnBiR3c2SXpkbU5HUXhNQ0l2UGp4d1lYUm9JR1E5SWsweE1pQXhPV2d4ZGkwemFDMHhXaUlnYzNSNWJHVTlJbVpwYkd3Nkl6UXhOekl4TkNJdlBqeHdZWFJvSUdROUlrMHhNaUF4T1hZeGFERjJMVEZhSWlCemRIbHNaVDBpWm1sc2JEb2pNakV6WkRBNElpOCtQSEJoZEdnZ1pEMGlUVEV5SURJd2RqRm9NWFl0TVZvaUlITjBlV3hsUFNKbWFXeHNPaU5sWW1WaVpXSWlMejQ4Y0dGMGFDQmtQU0pOTVRJZ01qVm9NWFl0TkdndE1Wb2lJSE4wZVd4bFBTSm1hV3hzT2lObVptWWlMejQ4Y0dGMGFDQmtQU0pOTVRZZ05IWXhhREZXTkZvaUlITjBlV3hsUFNKbWFXeHNPaU5rT1dRME5EUWlMejQ4Y0dGMGFDQmtQU0pOTVRrZ01UTjJNV2d4ZGkweFdpSWdjM1I1YkdVOUltWnBiR3c2STJObE5tVXdaaUl2UGp3dmMzWm5QZz09In0=";
    //   const data = await fileService.getJsonFromUri(uri);
    //   expect(data).toHaveProperty("image");
    //   expect(data).toHaveProperty("attributes");
    // });
    // it("Create File from URI", async () => {
    //   const uri =
    //     "https://images.chosun.com/resizer/fo-0AnY_2j3QZ2DbEuxxVc0VSZQ=/616x0/smart/cloudfront-ap-northeast-1.images.arcpublishing.com/chosun/6Y6TZ5MYRVGFDNVP6FAEPRLIKQ.jpg";
    //   const file = await fileService.addFileFromUri(uri, "test", "test");
    //   expect(file).toHaveProperty("_id");
    // });
    // it("Create File from URI(IPFS)", async () => {
    //   const uri = "ipfs://QmarGRwVKPaCe2s5QSSTMEdbYDwKxFz6bAn58YZPPcWc7k/1";
    //   const file = await fileService.addFileFromUri(uri, "test", "test");
    //   expect(file).toHaveProperty("_id");
    // }, 15000);
    // it("Create File from Encoded", async () => {
    //   const uri =
    //     "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWluWU1pbiBtZWV0IiB2aWV3Qm94PSIwIDAgMjQgMjQiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PHBhdGggZD0iTTE4IDloMXYxaDF2MWgtMXYxaDF2MmgtMXYyaC0ydjFoLTF2LTFoLTF2MWgtMXYxaDJ2MWgydjFoMXYxaDF2MWgxdjNoNFYwSDB2MjVoNHYtM2gxdi0xaDF2LTFoMXYtMWgydi0xaDJ2LTJoLTF2MUg5di0ySDh2LTFIN3YtMWgxdi0xSDd2LTFoMVY5aDFWOEg4VjdoMlY1aDF2MWgyVjRoMXYxaDJWNGgxdjJoMVptMSAwVjhoMXYxWk05IDRoMXYxSDlaIiBzdHlsZT0iZmlsbDojZjZjOTQ2Ii8+PHBhdGggZD0iTTggMTF2MWgxdi0xWm0xIDJIOHYxaDFabTEgMnYtMUg5djFabTktMXYtMWgtMXYxWiIgc3R5bGU9ImZpbGw6I2Y2Yzk0NiIvPjxwYXRoIGQ9Ik00IDI1aDF2LTNINFptMS0zaDF2LTFINVptMS0xaDF2LTFINlptNS0zSDl2MUg3djFoMnYyaDF2LTJoMVptLTIgNnYtMUg3djFaIiBzdHlsZT0iZmlsbDojYmMwMDAwIi8+PHBhdGggZD0iTTExIDIwdjJoLTF2MWgxdjJoMXYtNVptMyAzaDF2LTFoLTF2LTJoLTF2NWgxWiIgc3R5bGU9ImZpbGw6I2JjMDAwMCIvPjxwYXRoIGQ9Ik0xNCAyMGgxdjJoMXYtMmgydi0xaC0ydi0xaC0yWm00IDR2LTFoLTJ2MVptMC0zaDF2LTFoLTFabTIgMXYtMWgtMXYxWm0wIDNoMXYtM2gtMVoiIHN0eWxlPSJmaWxsOiNiYzAwMDAiLz48cGF0aCBkPSJNNSAyNWgxdi0zSDVabTItNEg2djFoMVptMCAwaDJ2LTFIN1ptMCAzdjFoMnYtMVptMy0yaDF2LTJoLTFabTUtMmgtMXYyaDFabTMgMGgtMnYxaDJabTAgNXYtMWgtMnYxWm0xLTRoLTF2MWgxWm0wIDRoMXYtM2gtMVoiIHN0eWxlPSJmaWxsOiNlNTAyMDIiLz48cGF0aCBkPSJNNyAyNXYtMmgydjJoMnYtMmgtMXYtMUg5di0xSDd2MUg2djNabTktM2gtMXYxaC0xdjJoMnYtMmgydjJoMXYtM2gtMXYtMWgtMloiIHN0eWxlPSJmaWxsOnJlZCIvPjxwYXRoIGQ9Ik03IDExdjFoMXYtMVptMy0zVjdIOXYxWm0wIDN2LTFIOXYxWm0yIDN2LTFIOXYxWm0tMiAydi0xSDl2MVptMS0xMFY1aC0xdjFabTEgM1Y4aC0ydjFabS0xLTJoMVY2aC0xWm0wIDl2MWgxdi0xWm0yIDB2LTJoLTF2MlptMS0xdjFoMXYtMVptMi05aDFWNWgtMnYzaDFabTIgOHYtMWgtMnYxWm0xLTVoLTJ2MWgyWm0tMSA1djFoMXYtMVptMi02aC0xdjFoMVoiIHN0eWxlPSJmaWxsOiNlNWEzMGYiLz48cGF0aCBkPSJNNyAxM3YxaDF2LTFabTkgMnYxaDF2LTFaIiBzdHlsZT0iZmlsbDojZGY5ZTEwIi8+PHBhdGggZD0iTTggN3YxaDFWN1ptMSA0di0xSDh2MVptMC0yaDFWOEg5Wm0yIDN2LTFIOXYxWm0tMiA1aDF2LTFIOVptMi04aC0xdjFoMVptLTEgN2gxdi0yaC0xWm0yLThoMVY3aDFWNGgtMXYyaC0xWm0xIDhoMXYtMWgtMVptMSAxaDF2LTFoLTFabTItM2gtMXYyaDFabTEtNlY3aDFWNmgtMnYyWm0tMSA4djFoMXYtMVptMy01aC0ydjFoMlptLTIgM3YxaDF2LTFabTMtMXYtMWgtMXYxWiIgc3R5bGU9ImZpbGw6I2U0ZGY0NyIvPjxwYXRoIGQ9Ik04IDl2MWgyVjlabTMgNHYtMUg4djFabS0xLTd2MmgyVjdoLTFWNlptMCA0djFoMXYtMVptMSA0djJoMXYtMlptMy03aC0xdjFoMlY1aC0xWm00IDJWN2gtMXYxaC0xdjFabS0xIDZ2LTFoLTF2MVptMy01aC0zdjFoM1ptLTEgMmgtMnYxaDJabS0xIDNoLTF2MWgxWiIgc3R5bGU9ImZpbGw6I2QzNzEwZSIvPjxwYXRoIGQ9Ik05IDE1di0xSDh2MVptOSAwdjFoMXYtMVoiIHN0eWxlPSJmaWxsOiNkZWQ3NDUiLz48cGF0aCBkPSJNOSA1aDFWNEg5WiIgc3R5bGU9ImZpbGw6I2RmOWQwZiIvPjxwYXRoIGQ9Ik0xMiA5aC0xdjRoMVptMC0xdjFoNFY4Wm0xIDZ2LTFoLTF2MVptMiAwaC0ydjFoMlptMSAwdi0xaC0xdjFabTAtMWgxVjloLTFaIiBzdHlsZT0iZmlsbDojNTMyMDBiIi8+PHBhdGggZD0iTTEyIDE3aC0xdjNoMVptMS0xdjRoMXYtNFoiIHN0eWxlPSJmaWxsOiMwYzBjMGMiLz48cGF0aCBkPSJNMTMgOWgtMXYxaDFabS0xIDJ2MWgxdi0xWm0yLTFoLTF2MWgxWm0tMSAzaDF2LTFoLTFabTItNGgtMXYxaDFabS0xIDJ2MWgxdi0xWm0xIDJoLTF2MWgxWm0wLTJoMXYtMWgtMVptMCAxdjFoMXYtMVoiIHN0eWxlPSJmaWxsOiM4YjU0MTAiLz48cGF0aCBkPSJNMTMgMTF2LTFoLTF2MVptLTEgMXYxaDF2LTFabTItM2gtMXYxaDFabTAgM3YtMWgtMXYxWm0tMSAyaDF2LTFoLTFabTEtNHYxaDF2LTFabTAgM2gxdi0xaC0xWm0xLTR2MWgxVjlabTEgM3YtMWgtMXYxWiIgc3R5bGU9ImZpbGw6IzdmNGQxMCIvPjxwYXRoIGQ9Ik0xMiAxOWgxdi0zaC0xWiIgc3R5bGU9ImZpbGw6IzQxNzIxNCIvPjxwYXRoIGQ9Ik0xMiAxOXYxaDF2LTFaIiBzdHlsZT0iZmlsbDojMjEzZDA4Ii8+PHBhdGggZD0iTTEyIDIwdjFoMXYtMVoiIHN0eWxlPSJmaWxsOiNlYmViZWIiLz48cGF0aCBkPSJNMTIgMjVoMXYtNGgtMVoiIHN0eWxlPSJmaWxsOiNmZmYiLz48cGF0aCBkPSJNMTYgNHYxaDFWNFoiIHN0eWxlPSJmaWxsOiNkOWQ0NDQiLz48cGF0aCBkPSJNMTkgMTN2MWgxdi0xWiIgc3R5bGU9ImZpbGw6I2NlNmUwZiIvPjwvc3ZnPg==";
    //   const file = await fileService.addFileFromUri(uri, "test", "test");
    //   expect(file).toHaveProperty("_id");
    // });
  });

  describe("File reads by id", () => {
    let file: cnst.LightFile;
    let userAgent: UserAgent;
    beforeAll(async () => {
      [file] = await fileSpec.getActiveFiles(1, adminAgent.fetch);
      userAgent = await userSpec.getUserAgentWithPassword();
    });

    it("refuses an anonymous read by id, single or batched", async () => {
      const anonFetch = await getOrSetupSignalTestFetch<SharedFetch>();
      await expect(anonFetch.file(file.id)).rejects.toThrow();
      await expect(anonFetch.lightFile(file.id)).rejects.toThrow();
      await expect(anonFetch.fileListInIds([file.id])).rejects.toThrow();
    });

    it("leaves the batch read to the console", async () => {
      await expect(userAgent.fetch.fileListInIds([file.id])).rejects.toThrow();
      expect((await adminAgent.fetch.fileListInIds([file.id])).map(({ id }) => id)).toEqual([file.id]);
    });

    it("still serves a signed-in account the file it polls after uploading", async () => {
      const [uploaded] = await fileSpec.getActiveFiles(1, userAgent.fetch);
      expect((await userAgent.fetch.lightFile(uploaded.id)).status).toBe("active");
    });

    it("stores an upload under a key its id alone does not name", () => {
      expect(file.url).not.toContain(`/${file.id}.`);
      expect(file.url).toMatch(new RegExp(`/${file.id}-[A-Za-z0-9_-]{22}\\.[a-z0-9]+$`));
    });
  });

  describe("Erasing one person's uploads", () => {
    it("deletes objects and rows but for the kept ones, and leaves only the address of a file stored elsewhere", async () => {
      const fileService = getLiveService<FileService>("file");
      const { File } = fileService.fileModel;
      const [agent, other] = [await userSpec.getUserAgentWithPassword(), await userSpec.getUserAgentWithPassword()];
      const [gone, kept, outside, pending] = await fileSpec.getActiveFiles(4, agent.fetch);
      const [others] = await fileSpec.getActiveFiles(1, other.fetch);
      const outsideUrl = "https://storage.invalid/old/photo.jpg";
      await File.updateById(outside.id, { url: outsideUrl });
      await File.updateById(pending.id, { status: "uploading" });

      expect(await fileService.eraseUploadsOf(agent.user.id, [kept.id])).toBe(1);
      const storedOf = async (id: string) => await File.findById(id, null, { withRemoved: true });
      expect((await storedOf(gone.id)) ?? null).toBeNull();
      await expect(fileService.readFileBuffer(gone as unknown as db.File)).rejects.toThrow();
      expect(await storedOf(outside.id)).toMatchObject({ url: outsideUrl, filename: "" });
      expect((await storedOf(outside.id))?.removedAt).toBeTruthy();
      expect(await fileService.isUploadedBy([outside.id], agent.user.id)).toBe(false);
      expect((await fileService.readFileBuffer(await fileService.getFile(kept.id))).length).toBeGreaterThan(0);
      expect((await fileService.readFileBuffer(await fileService.getFile(others.id))).length).toBeGreaterThan(0);

      await File.updateById(pending.id, { status: "active" });
      expect(await fileService.eraseUploadsOf(agent.user.id, [kept.id])).toBe(0);
      expect((await storedOf(pending.id)) ?? null).toBeNull();

      const [named, unnamed] = await fileSpec.getActiveFiles(2, agent.fetch);
      expect(await fileService.eraseSomeUploadsOf(agent.user.id, [named.id, others.id])).toBe(0);
      expect((await storedOf(named.id)) ?? null).toBeNull();
      expect((await fileService.readFileBuffer(await fileService.getFile(unnamed.id))).length).toBeGreaterThan(0);
      expect((await fileService.readFileBuffer(await fileService.getFile(others.id))).length).toBeGreaterThan(0);
    });
  });

  describe("File Upload Ticket", () => {
    let fileTicket: cnst.FileUploadTicket;

    it("publishes the ticket request to agents and keeps the upload itself off MCP", async () => {
      const fetch = await getOrSetupSignalTestFetch<SharedFetch>();
      const lookup = new DictionaryLookup("en");
      const serializedSignal = (fetch as unknown as { serializedSignal: Record<string, SerializedSignal> })
        .serializedSignal;
      const mcp = new McpDocument(serializedSignal, { resolveDescription: (key) => lookup.text(key) });
      expect(mcp.findTool("requestFileUpload")).toBeDefined();
      expect(mcp.undescribed.map(({ key }) => key)).not.toContain("requestFileUpload");
      expect(mcp.findTool("addFilesByTicket")).toBeUndefined();
    });
    it("refuses a ticket request without a session", async () => {
      const fetch = await getOrSetupSignalTestFetch<SharedFetch>();
      await expect(fetch.requestFileUpload("banner", null)).rejects.toThrow();
    });
    it("issues a ticket to a signed-in account", async () => {
      fileTicket = await adminAgent.fetch.requestFileUpload("banner", null);
      expect(fileTicket.ticket.length).toBeGreaterThan(0);
      expect(new URL(fileTicket.uploadUrl).pathname).toEndWith("/file/addFilesByTicket");
      expect(fileTicket.expiresAt.isAfter(dayjs())).toBe(true);
    });
    it("uploads files from a plain multipart POST carrying the ticket", async () => {
      const [fileList] = fileSpec.getFileInputSamples(2);
      const response = await fileSpec.postFilesWithTicket(fileTicket, fileList);
      expect(response.status).toBe(200);
      const uploaded = (await response.json()) as { id: string }[];
      expect(uploaded).toHaveLength(2);
      const files = await Promise.all(uploaded.map(({ id }) => fileSpec.waitUploadedFile(id, adminAgent.fetch)));
      for (const file of files) {
        expect(file.status).toBe("active");
        expect(file.url).toContain("/banner/default/");
      }
    });
    it("refuses a ticket that was already spent", async () => {
      const [fileList] = fileSpec.getFileInputSamples(1);
      const response = await fileSpec.postFilesWithTicket(fileTicket, fileList);
      expect(response.status).toBe(401);
    });
    it("refuses a ticket it never issued", async () => {
      const fetch = await getOrSetupSignalTestFetch<SharedFetch>();
      const [fileList] = fileSpec.getFileInputSamples(1);
      await expect(fetch.addFilesByTicket(fileList, "not-a-ticket")).rejects.toThrow();
    });
  });

  describe("A file sent in parts", () => {
    const film = new File([new Uint8Array(20_000_000).map((_, i) => (i * 31) % 251)], "film.mp4", {
      type: "video/mp4",
    });
    const startOf = async (agent: AdminAgent | UserAgent, file = film) =>
      await agent.fetch.startFileUpload(file.name, file.type, file.size, dayjs(), "film", null);
    const storedOf = async (fileId: string) => {
      const file = await fileSpec.waitUploadedFile(fileId, adminAgent.fetch);
      return { file, bytes: await getLiveService<FileService>("file").readFileBuffer(file as unknown as db.File) };
    };
    const partsLeft = async () =>
      (await getLiveService<FileService>("file").storageApi.listObjects("fileParts/")).map(({ path }) => path);

    it("is one file again, whatever the order of its parts, and a part may come twice", async () => {
      const key = await startOf(adminAgent);
      expect(await adminAgent.fetch.lightFile(key.fileId)).toMatchObject({ status: "uploading", size: film.size });
      const parts = fileSpec.partsOf(film, key);
      expect(parts.map(({ size }) => size)).toEqual([key.partSize, key.partSize, film.size - 2 * key.partSize]);
      for (const index of [2, 0, 0, 1])
        expect((await fileSpec.postFilePart(key, parts[index] as Blob, index)).status).toBe(200);
      const { file, bytes } = await storedOf(key.fileId);
      expect(file).toMatchObject({ status: "active", filename: "film.mp4" });
      expect(file.url).toMatch(/\/film\/default\/.*\.mp4$/);
      expect(Bun.hash(bytes)).toBe(Bun.hash(await film.arrayBuffer()));
      expect((await fileSpec.postFilePart(key, parts[1] as Blob, 1)).status).toBe(200);
      await until(async () => !(await partsLeft()).length);
    });

    it("loses the place a picture was taken, as any upload does", async () => {
      const photo = photoTakenAt({ order: "II", latitude: [37, 30, 44], longitude: [127, 2, 5] });
      const upload = new File([photo.bytes], "beach.jpg", { type: "image/jpeg" });
      const key = await startOf(adminAgent, upload);
      await fileSpec.postFilePart(key, upload, 0);
      expect(photo.placeIn((await storedOf(key.fileId)).bytes)).toEqual([]);
    });

    it("gives no hint of its parts with its address, also while they still lie there", async () => {
      const { storageApi } = getLiveService<FileService>("file");
      const { bytes } = photoTakenAt({ order: "II", latitude: [37, 30, 44], longitude: [127, 2, 5] });
      const upload = new File([bytes], "a.jpg", { type: "image/jpeg" });
      Object.defineProperty(storageApi, "deleteDataByPath", { configurable: true, value: async () => false });
      const key = await startOf(adminAgent, upload);
      await fileSpec.postFilePart(key, upload, 0);
      const { file } = await storedOf(key.fileId);
      Reflect.deleteProperty(storageApi, "deleteDataByPath");
      const [left = ""] = await partsLeft();
      expect(left).toStartWith("fileParts/");
      expect(left).not.toContain(key.fileId);
      const guess = `${storageApi.urlPrefix}/fileParts/${file.url.split("/").at(-1)}.0`;
      expect((await fetch(new URL(guess, getServerOrigin()))).status).toBe(404);
      await storageApi.deleteDataByPath(left);
    });

    it("takes no part of another size, no index past the end and no foreign key", async () => {
      const key = await startOf(adminAgent);
      const [part, , last] = fileSpec.partsOf(film, key) as [Blob, Blob, Blob];
      expect((await fileSpec.postFilePart(key, last, 0)).status).toBe(400);
      for (const index of [3, -1, 1.5]) expect((await fileSpec.postFilePart(key, part, index)).status).toBe(400);
      const other = await startOf(adminAgent);
      expect((await fileSpec.postFilePart({ ...key, key: other.key }, part, 0)).status).toBe(401);
      expect(await partsLeft()).toEqual([]);
    });

    it("is refused before a row is made when it is empty or too large, and without a session", async () => {
      const fetch = await getOrSetupSignalTestFetch<SharedFetch>();
      const start = async (size: number, type: string) =>
        await adminAgent.fetch.startFileUpload("a", type, size, null, "film", null);
      await expect(start(0, "video/mp4")).rejects.toThrow(/fileEmpty/);
      await expect(start(2 * 1024 ** 3 + 1, "video/mp4")).rejects.toThrow(/fileTooLarge/);
      await expect(start(200 * 1024 ** 2, "image/png")).rejects.toThrow(/fileTooLarge/);
      await expect(fetch.startFileUpload("a", "video/mp4", 1, null, "film", null)).rejects.toThrow();
    });

    it("ends with the session that asked for it", async () => {
      const agent = await userSpec.getUserAgentWithPassword();
      const key = await startOf(agent);
      const [first, second] = fileSpec.partsOf(film, key) as [Blob, Blob];
      expect((await fileSpec.postFilePart(key, first, 0)).status).toBe(200);
      await agent.fetch.signoutUser(null);
      expect((await fileSpec.postFilePart(key, second, 1)).status).toBe(401);
      expect((await adminAgent.fetch.lightFile(key.fileId)).status).toBe("failed");
      expect(await partsLeft()).toEqual([]);
    });

    it("waits for its sender past the fifteen minutes of other uploads, and fails when its key has ended", async () => {
      const service = getLiveService<FileService>("file");
      const key = await startOf(adminAgent);
      await fileSpec.postFilePart(key, fileSpec.partsOf(film, key)[0] as Blob, 0);
      const { File } = service.fileModel;
      await File.updateOne({ id: key.fileId }, { updatedAt: dayjs().subtract(1, "hour") });
      await service.failStaleUploads();
      expect((await adminAgent.fetch.lightFile(key.fileId)).status).toBe("uploading");
      await File.updateOne({ id: key.fileId }, { partsUntil: dayjs().subtract(1, "second") });
      expect((await fileSpec.postFilePart(key, fileSpec.partsOf(film, key)[1] as Blob, 1)).status).toBe(401);
      await service.failStaleUploads();
      expect((await adminAgent.fetch.lightFile(key.fileId)).status).toBe("failed");
      expect(await partsLeft()).toEqual([]);
    });

    it("is refused in one part past 16 MB before its form is read", async () => {
      const key = await startOf(adminAgent);
      expect((await fileSpec.postFilePart({ ...key, key: "wrong" }, film, 0)).status).toBe(413);
    });

    it("takes no part once its record has failed, so that the sender keeps its copy or says so", async () => {
      const key = await startOf(adminAgent);
      const [first] = fileSpec.partsOf(film, key) as [Blob];
      const { File } = getLiveService<FileService>("file").fileModel;
      await File.updateOne({ id: key.fileId }, { status: "failed" });
      expect((await fileSpec.postFilePart(key, first, 0)).status).toBe(401);
      expect(await partsLeft()).toEqual([]);
    });

    it("is put together by another instance when the one at it is gone", async () => {
      const service = getLiveService<FileService>("file");
      const { storageApi } = service;
      const key = await startOf(adminAgent);
      const parts = fileSpec.partsOf(film, key);
      let isTaken = false;
      const value = async () => void (isTaken = true);
      Object.defineProperty(storageApi, "uploadDataFromStream", { configurable: true, value });
      for (const [index, part] of parts.entries()) await fileSpec.postFilePart(key, part, index);
      await until(() => isTaken);
      Reflect.deleteProperty(storageApi, "uploadDataFromStream");
      await service.failStaleUploads();
      expect((await adminAgent.fetch.lightFile(key.fileId)).status).toBe("uploading");
      await service.fileModel.File.updateOne({ id: key.fileId }, { joiningUntil: dayjs().subtract(1, "second") });
      await service.failStaleUploads();
      expect(Bun.hash((await storedOf(key.fileId)).bytes)).toBe(Bun.hash(await film.arrayBuffer()));
    });
  });

  describe("What many files in parts do to a server", () => {
    type StreamRequest = Parameters<FileService["storageApi"]["uploadDataFromStream"]>[0];
    let service: FileService;
    beforeAll(() => {
      service = getLiveService<FileService>("file");
    });
    afterEach(() => {
      Reflect.deleteProperty(service.storageApi, "uploadDataFromStream");
      Reflect.deleteProperty(service.storageApi, "listObjects");
      Reflect.deleteProperty(service.storageApi, "uploadDataFromReadableStream");
      Reflect.deleteProperty(service.fileModel, "listLapsedParts");
    });
    const onStream = (join: (upload: () => Promise<void>, request: StreamRequest) => Promise<unknown>) => {
      const upload = service.storageApi.uploadDataFromStream.bind(service.storageApi);
      Object.defineProperty(service.storageApi, "uploadDataFromStream", {
        configurable: true,
        value: async (request: StreamRequest) => await join(async () => await upload(request), request),
      });
    };
    const rowOf = async (id: string) => (await service.fileModel.loadFile(id)) as db.File;
    const start = async (type: string, purpose = "film") => {
      const file = new File(["0123456789"], "a", { type });
      const key = await adminAgent.fetch.startFileUpload(file.name, file.type, file.size, dayjs(), purpose, null);
      return { id: key.fileId, send: async () => (await fileSpec.postFilePart(key, file, 0)).status };
    };

    it("joins one picture after another, and three films at a time", async () => {
      const most = { image: 0, video: 0 };
      const running = { image: 0, video: 0 };
      onStream(async (upload, { mimetype }) => {
        const kind = mimetype?.startsWith("image/") ? "image" : "video";
        running[kind] += 1;
        most[kind] = Math.max(most[kind], running[kind]);
        await Bun.sleep(20);
        await upload();
        running[kind] -= 1;
      });
      const types = Array.from({ length: 24 }, (_, idx) => (idx % 2 ? "image/bmp" : "video/mp4"));
      const files = await Promise.all(types.map(async (type) => await start(type)));
      await Promise.all(files.map(async ({ send }) => expect(await send()).toBe(200)));
      for (const { id } of files) expect((await fileSpec.waitUploadedFile(id, adminAgent.fetch)).status).toBe("active");
      expect(most.image).toBe(1);
      expect(most.video).toBeLessThanOrEqual(3);
    });

    it("lets a file wait for its turn past the end of its key, and a part that comes again changes nothing", async () => {
      const gate = Promise.withResolvers<void>();
      onStream(async (upload) => {
        await gate.promise;
        await upload();
      });
      const [first, second] = [await start("image/bmp"), await start("image/bmp")];
      await first.send();
      await until(async () => (await rowOf(first.id)).parts?.tries === 1);
      await second.send();
      expect(await second.send()).toBe(200);
      const waiting = await rowOf(second.id);
      expect(waiting.parts?.tries).toBe(0);
      expect(waiting.joiningUntil?.isAfter(dayjs())).toBe(false);
      await service.fileModel.File.updateOne({ id: second.id }, { partsUntil: dayjs().subtract(1, "minute") });
      await service.failStaleUploads();
      gate.resolve();
      for (const { id } of [first, second])
        expect((await fileSpec.waitUploadedFile(id, adminAgent.fetch)).status).toBe("active");
    });

    it("keeps a file whose last part was answered for after the cleaning had listed it", async () => {
      const gate = Promise.withResolvers<void>();
      onStream(async (upload) => {
        await gate.promise;
        await upload();
      });
      const { id, send } = await start("video/mp4");
      const lapsed = await rowOf(id);
      expect(await send()).toBe(200);
      Object.defineProperty(service.fileModel, "listLapsedParts", { configurable: true, value: async () => [lapsed] });
      await service.failStaleUploads();
      gate.resolve();
      expect((await fileSpec.waitUploadedFile(id, adminAgent.fetch)).status).toBe("active");
    });

    it("says no to a last part whose file was given up on its way, and leaves nothing of it in storage", async () => {
      const store = service.storageApi.uploadDataFromReadableStream.bind(service.storageApi);
      const { id, send } = await start("video/mp4");
      Object.defineProperty(service.storageApi, "uploadDataFromReadableStream", {
        configurable: true,
        value: async (request: Parameters<typeof store>[0]) => {
          await service.fileModel.File.updateOne({ id }, { partsUntil: dayjs().subtract(1, "second") });
          await service.failStaleUploads();
          return await store(request);
        },
      });
      expect(await send()).toBe(401);
      expect((await rowOf(id)).status).toBe("failed");
      expect(await service.storageApi.listObjects("fileParts/")).toEqual([]);
    });

    it("tries a file that storage refuses five times, each later than the last, and gives it up", async () => {
      let tries = 0;
      onStream(async (_, { uploadFail }) => {
        tries += 1;
        await uploadFail?.(new Error("bucket unreachable"));
      });
      const { id, send } = await start("video/mp4");
      await send();
      for (const minutes of [20, 40, 80, 160]) {
        await until(async () => !!(await rowOf(id)).joiningUntil?.isAfter(dayjs().add(minutes - 1, "minute")));
        expect((await rowOf(id)).status).toBe("uploading");
        await service.fileModel.File.updateOne({ id }, { joiningUntil: dayjs().subtract(1, "second") });
        await service.failStaleUploads();
      }
      await until(async () => (await rowOf(id)).status === "failed");
      expect(tries).toBe(5);
      await until(async () => !(await service.storageApi.listObjects("fileParts/")).length);
    });

    it("stores a file whose type is too long for the name of a folder", async () => {
      const { id, send } = await start("video/mp4", "a".repeat(300));
      await send();
      expect(await fileSpec.waitUploadedFile(id, adminAgent.fetch)).toMatchObject({
        status: "active",
        url: expect.stringContaining(`/${"a".repeat(100)}/default/`),
      });
    });

    it("still fails an upload of the other kind on time while the bucket does not answer", async () => {
      const [fileList, metas] = fileSpec.getFileInputSamples(1);
      onStream(async () => undefined);
      const [old] = await adminAgent.fetch.addFiles(fileList, JSON.stringify(metas), "test", null);
      const lapsed = await start("video/mp4");
      await service.fileModel.File.updateOne({ id: old.id }, { updatedAt: dayjs().subtract(1, "hour") });
      await service.fileModel.File.updateOne({ id: lapsed.id }, { partsUntil: dayjs().subtract(1, "minute") });
      Object.defineProperty(service.storageApi, "listObjects", {
        configurable: true,
        value: async () => await Promise.reject(new Error("bucket unreachable")),
      });
      await expect(service.failStaleUploads()).rejects.toThrow("bucket unreachable");
      expect((await rowOf(old.id)).status).toBe("failed");
    });

    it("opens no more than sixty of them a minute for one account", async () => {
      const { fetch } = await userSpec.getUserAgentWithPassword();
      const starts = Array.from(
        { length: 70 },
        async () => await fetch.startFileUpload("a", "video/mp4", 1, null, "film", null),
      );
      const refused = (await Promise.allSettled(starts)).filter(({ status }) => status === "rejected");
      expect(refused.length).toBeGreaterThanOrEqual(10);
      expect(String((refused[0] as PromiseRejectedResult).reason)).toContain("tooManyRequests");
    });
  });

  describe("A picture that says where it was taken", () => {
    const photo = photoTakenAt({ order: "II", latitude: [37, 30, 44], longitude: [127, 2, 5] });
    const storedOf = async (uploadedAs: string) => {
      const upload = new File([photo.bytes], "beach.jpg", { type: uploadedAs });
      const [file] = await adminAgent.fetch.addFiles([upload] as never, "[{}]", "test", null);
      const { url } = await fileSpec.waitUploadedFile(file.id, adminAgent.fetch);
      return await getLiveService<FileService>("file").readFileBuffer({ ...file, url } as unknown as db.File);
    };

    it("is stored without the place, turned the way it was", async () => {
      expect(photo.placeIn(photo.bytes)).toHaveLength(6);
      const stored = await storedOf("image/jpeg");
      expect(photo.placeIn(stored)).toEqual([]);
      expect(photo.orientationIn(stored)).toBe(6);
      expect(stored.length).toBe(photo.bytes.length);
    });

    it("keeps the place for an app that asks for it", async () => {
      const { uploadPolicy } = getLiveService<FileService>("file");
      uploadPolicy.keepPhotoPlace = true;
      try {
        expect(photo.placeIn(await storedOf("image/jpeg"))).toHaveLength(6);
      } finally {
        uploadPolicy.keepPhotoPlace = false;
      }
    });
  });

  describe("An upload that does not end well", () => {
    let userAgent: UserAgent;
    beforeAll(async () => {
      userAgent = await userSpec.getUserAgentWithPassword();
    });
    const addFile = async () => {
      const [fileList, metas] = fileSpec.getFileInputSamples(1);
      const [file] = await userAgent.fetch.addFiles(fileList, JSON.stringify(metas), "test", null);
      return file;
    };

    it("is refused as a mistake of the caller's when its description cannot be read", async () => {
      const [fileList] = fileSpec.getFileInputSamples(1);
      for (const metas of ["not json", "{}", "[]"])
        await expect(userAgent.fetch.addFiles(fileList, metas, "test", null)).rejects.toThrow(
          /fileStreamsAndMetasMismatch/,
        );
      const [file] = await userAgent.fetch.addFiles(fileList, '[{"lastModifiedAt":"yesterday"}]', "test", null);
      expect(file.lastModifiedAt.isValid()).toBe(true);
    });

    it("turns failed at once when storage refuses the bytes", async () => {
      const { storageApi } = getLiveService<FileService>("file");
      Object.defineProperty(storageApi, "uploadDataFromStream", {
        configurable: true,
        value: async ({ uploadFail }: Parameters<typeof storageApi.uploadDataFromStream>[0]) =>
          await uploadFail?.(new Error("bucket unreachable")),
      });
      const file = await addFile();
      Reflect.deleteProperty(storageApi, "uploadDataFromStream");
      expect((await fileSpec.waitUploadedFile(file.id, userAgent.fetch)).status).toBe("failed");
    });

    it("leaves no object behind for a file removed while its bytes were on their way", async () => {
      const fileService = getLiveService<FileService>("file");
      const { storageApi } = fileService;
      const upload = storageApi.uploadDataFromStream.bind(storageApi);
      const settled = Promise.withResolvers<string>();
      const removed = Promise.withResolvers<void>();
      Object.defineProperty(storageApi, "uploadDataFromStream", {
        configurable: true,
        value: async (request: Parameters<typeof storageApi.uploadDataFromStream>[0]) =>
          await upload({
            ...request,
            uploadSuccess: async (url) => {
              await removed.promise;
              await request.uploadSuccess(url);
              settled.resolve(url);
            },
          }),
      });
      const file = await addFile();
      Reflect.deleteProperty(storageApi, "uploadDataFromStream");
      await fileService.removeFile(file.id);
      removed.resolve();
      const orphan = { filename: "image.jpg", url: await settled.promise } as unknown as db.File;
      await expect(fileService.readFileBuffer(orphan)).rejects.toThrow();
    });
  });
});
