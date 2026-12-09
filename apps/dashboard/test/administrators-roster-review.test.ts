import { describe, expect, test } from "bun:test";
import {
  chainRootMismatch,
  diffReview,
  draftedAdmins,
  draftedRevokedSigners,
  revokedSignerRows,
  shortKeyId,
  type RosterPersonView,
} from "../src/features/administrators/roster-review";

const alice = {
  userId: "11111111-1111-4111-8111-111111111111",
  name: "陳小明",
  passkeyKeyIds: ["sha256:aa"],
};
const bob = {
  userId: "22222222-2222-4222-8222-222222222222",
  name: "林小華",
  passkeyKeyIds: ["sha256:bb"],
};
const carol = { userId: "33333333-3333-4333-8333-333333333333", name: "王小美", passkeyKeyIds: [] };
const people: RosterPersonView[] = [alice, bob, carol];

describe("the review says what the version changes", () => {
  test("the first list names its administrators", () => {
    const review = diffReview(people, {
      genesis: false,
      current: [],
      next: [alice.userId, bob.userId],
    });
    expect(review.sentence).toBe("建立管理員名單，共 2 位管理員");
    expect(review.rows).toEqual([{ label: "管理員", value: "陳小明、林小華" }]);
  });

  test("an added and a removed administrator are both named", () => {
    const review = diffReview(people, {
      genesis: true,
      current: [alice.userId, bob.userId],
      next: [alice.userId, carol.userId],
    });
    expect(review.sentence).toBe("新增 王小美 為管理員；移除 林小華 的管理員身分");
    expect(review.rows).toEqual([
      { label: "新增", value: "王小美" },
      { label: "移除", value: "林小華" },
    ]);
  });

  test("an unchanged list says so", () => {
    const review = diffReview(people, {
      genesis: true,
      current: [alice.userId],
      next: [alice.userId],
    });
    expect(review.sentence).toBe("管理員名單不變");
    expect(review.rows).toEqual([]);
  });
});

describe("the draft is checked against each administrator's own Passkeys before anything is signed", () => {
  test("a drafted chain root that is one of the person's Passkeys passes", () => {
    const drafted = draftedAdmins({
      admins: [{ userId: alice.userId, chainRootKeyId: "sha256:aa" }],
    } as never);
    expect(chainRootMismatch(people, drafted)).toBeNull();
  });

  test("a chain root that is not the person's Passkey refuses to sign, and names the person", () => {
    const drafted = [{ userId: bob.userId, chainRootKeyId: "sha256:aa" }];
    expect(chainRootMismatch(people, drafted)).toBe("林小華");
  });

  test("an administrator with no signing Passkey cannot be named", () => {
    expect(chainRootMismatch(people, [{ userId: carol.userId, chainRootKeyId: "sha256:cc" }])).toBe(
      "王小美",
    );
  });

  test("a draft without the expected shape is refused", () => {
    expect(() => draftedAdmins({ admins: "nope" } as never)).toThrow();
    expect(() => draftedAdmins({ admins: [{ userId: 1 }] } as never)).toThrow();
  });
});

describe("the revoked signers the version carries are shown read-only", () => {
  const revoked = {
    userId: bob.userId,
    keyId: "sha256:ca3e96bc0b413a628d7079bc9cee7b3c631027d82704a549178055b08800b99d",
    revokedAtChainSeq: 2,
    revokedAtHeadHash: "n6t-XKCb",
  };

  test("the drafted list is read as the protocol writes it, and an empty list is none", () => {
    expect(draftedRevokedSigners({ revokedSigners: [revoked] } as never)).toEqual([revoked]);
    expect(draftedRevokedSigners({ revokedSigners: [] } as never)).toEqual([]);
  });

  test("a draft without the field is refused, not read as no revocations", () => {
    expect(() => draftedRevokedSigners({} as never)).toThrow();
    expect(() => draftedRevokedSigners({ revokedSigners: [{ userId: 1 }] } as never)).toThrow();
  });

  test("each row names the person and the short key id", () => {
    expect(shortKeyId(revoked.keyId)).toBe("ca3e96bc");
    expect(revokedSignerRows(people, [revoked])).toEqual([
      { label: "已撤銷的金鑰", value: "林小華 · 金鑰 ca3e96bc" },
    ]);
    expect(revokedSignerRows(people, [])).toEqual([]);
  });
});
