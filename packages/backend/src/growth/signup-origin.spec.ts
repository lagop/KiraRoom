import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { RegisterDto } from "../auth/dto/register.dto";
import { marketingSiteRequest, marketingSiteUrl } from "./marketing-site";
import { newReferralCode, normalizeReferralCode } from "./referral-code";
import { cleanTag, signupChannel, signupOrigin } from "./signup-origin";

describe("where a signup came from", () => {
  it("keeps a label it can group by, whatever was typed in the link", () => {
    expect(cleanTag("Instagram DM", 40)).toBe("instagram-dm");
    expect(cleanTag("Gestoría Ruiz", 40)).toBe("gestoria-ruiz");
    expect(cleanTag("<script>alert(1)</script>", 40)).toBe("script-alert-1-script");
    expect(cleanTag("a".repeat(90), 40)).toHaveLength(40);
    expect(cleanTag("¡!", 40)).toBeNull();
    expect(cleanTag(["instagram"], 40)).toBeNull();
  });

  it("another salon's link counts as a recommendation, whatever else it carried", () => {
    expect(signupOrigin({ source: "whatsapp", campaign: "enero" }, { referred: true })).toEqual({
      signupSource: "recomendacion",
      signupMedium: null,
      signupCampaign: "enero",
      heardFrom: null,
    });
  });

  it("only takes the answers the form offers", () => {
    expect(signupOrigin({ heardFrom: "instagram" }).heardFrom).toBe("instagram");
    expect(signupOrigin({ heardFrom: "mi prima" }).heardFrom).toBeNull();
  });

  it("the channel is the link's, then her answer, then directo", () => {
    expect(signupChannel({ signupSource: "visita", heardFrom: "google" })).toBe("visita");
    expect(signupChannel({ signupSource: null, heardFrom: "google" })).toBe("google");
    expect(signupChannel({})).toBe("directo");
  });

  it("an odd origin never refuses the signup: it is left out", () => {
    const dto = plainToInstance(RegisterDto, {
      utmSource: { $ne: null },
      utmMedium: ["a"],
      utmCampaign: "x".repeat(5000),
      heardFrom: 7,
      referralCode: null,
    });
    const refused = validateSync(dto).map((e) => e.property);
    for (const field of ["utmSource", "utmMedium", "utmCampaign", "heardFrom", "referralCode"]) {
      expect(refused).not.toContain(field);
    }
    expect(dto.utmSource).toBeUndefined();
    expect(dto.utmCampaign).toHaveLength(200);
  });
});

describe("referral codes", () => {
  it("are eight characters that cannot be confused, and are read in any case", () => {
    for (let i = 0; i < 200; i++) expect(newReferralCode()).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
    const code = newReferralCode();
    expect(normalizeReferralCode(` ${code.toLowerCase()} `)).toBe(code);
    expect(normalizeReferralCode("ABC")).toBeNull();
    expect(normalizeReferralCode("ABCDEFG0")).toBeNull();
    expect(normalizeReferralCode({ not: null })).toBeNull();
  });
});

describe("kiraroom.com calling the API", () => {
  const ask = (origin: string | undefined, path: string) => marketingSiteRequest({ path, headers: { origin } }, "https://kiraroom.com");

  it("may call the kit's routes, with or without www", () => {
    expect(ask("https://kiraroom.com", "/api/v1/public/leads")).toBe(true);
    expect(ask("https://www.kiraroom.com", "/api/v1/public/leads/confirm/abc")).toBe(true);
  });

  it("may not call anything else, and no other site may call these", () => {
    expect(ask("https://kiraroom.com", "/api/v1/auth/login")).toBe(false);
    expect(ask("https://kiraroom.com", "/api/v1/public/leads-other")).toBe(false);
    expect(ask("https://kiraroom.com.evil.es", "/api/v1/public/leads")).toBe(false);
    expect(ask("http://kiraroom.com", "/api/v1/public/leads")).toBe(false);
    expect(ask(undefined, "/api/v1/public/leads")).toBe(false);
  });

  it("its address can be another one in a test environment", () => {
    expect(marketingSiteUrl(() => undefined)).toBe("https://kiraroom.com");
    expect(marketingSiteUrl(() => "http://localhost:8790/")).toBe("http://localhost:8790");
  });
});
