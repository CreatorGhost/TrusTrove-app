import { describe, it, expect, vi, beforeEach } from "vitest";
import { BaseContractClient, freighterNetworkFor } from "./base.js";
import * as config from "./config.js";
import { rpc, xdr, Networks } from "@stellar/stellar-sdk";
import * as freighter from "@stellar/freighter-api";

vi.mock("./config.js");
vi.mock("@stellar/freighter-api");
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  class MockTransactionBuilder extends actual.TransactionBuilder {}
  MockTransactionBuilder.fromXDR = vi.fn().mockReturnValue("mock-tx") as any;
  return { ...actual, TransactionBuilder: MockTransactionBuilder };
});

const CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const ACCOUNT = "GACR43ILX6H4PGAOO5QKSZLU4ZJMGT3E66EAUDPLM5J6YTP4Y3PSHWGB";
const CUSTOM_PASSPHRASE = "My Private Network ; December 2026";

class TestClient extends BaseContractClient {
  public testWriteContract(method: string, args: xdr.ScVal[], pk: string) {
    return this.writeContract(method, args, pk);
  }
}

describe("freighterNetworkFor", () => {
  it.each([
    [Networks.PUBLIC, "PUBLIC"],
    [Networks.TESTNET, "TESTNET"],
    [Networks.FUTURENET, "FUTURENET"],
    [Networks.STANDALONE, "STANDALONE"],
  ])("maps %s to %s", (passphrase, expected) => {
    expect(freighterNetworkFor(passphrase)).toBe(expected);
  });

  it("returns undefined for an unknown passphrase", () => {
    expect(freighterNetworkFor(CUSTOM_PASSPHRASE)).toBeUndefined();
    expect(freighterNetworkFor("")).toBeUndefined();
    expect(freighterNetworkFor("toString")).toBeUndefined();
  });
});

describe("writeContract signing options", () => {
  let mockServer: any;

  function useNetwork(networkPassphrase: string) {
    vi.mocked(config.getConfig).mockReturnValue({
      networkPassphrase,
      horizonUrl: "https://horizon.example.org",
      sorobanRpcUrl: "https://soroban.example.org",
      contractIds: {
        registry: CONTRACT,
        invoice: CONTRACT,
        pool: CONTRACT,
        escrow: CONTRACT,
        agentRegistry: CONTRACT,
      },
      usdc: { issuer: "GBUSDC", assetCode: "USDC" },
    } as any);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockServer = {
      getAccount: vi.fn().mockResolvedValue({
        accountId: () => ACCOUNT,
        sequenceNumber: () => "1",
        incrementSequenceNumber: vi.fn(),
      }),
      simulateTransaction: vi.fn().mockResolvedValue({
        result: { retval: xdr.ScVal.scvVoid() },
        transactionData: { getReadOnly: () => [], getReadWrite: () => [] },
        minResourceFee: "100",
      }),
      prepareTransaction: vi.fn().mockResolvedValue({
        toXDR: vi.fn().mockReturnValue("mock-xdr"),
      }),
      sendTransaction: vi
        .fn()
        .mockResolvedValue({ status: "PENDING", hash: "mock-hash" }),
      getTransaction: vi
        .fn()
        .mockResolvedValue({ status: rpc.Api.GetTransactionStatus.SUCCESS }),
    };
    vi.mocked(config.getSorobanServer).mockReturnValue(
      mockServer as unknown as rpc.Server,
    );
    vi.mocked(freighter.signTransaction).mockResolvedValue("signed-xdr");
  });

  it.each([
    [Networks.PUBLIC, "PUBLIC"],
    [Networks.TESTNET, "TESTNET"],
    [Networks.FUTURENET, "FUTURENET"],
    [Networks.STANDALONE, "STANDALONE"],
  ])("labels %s as %s", async (passphrase, expected) => {
    useNetwork(passphrase);
    await new TestClient(CONTRACT).testWriteContract("m", [], ACCOUNT);

    expect(freighter.signTransaction).toHaveBeenCalledWith("mock-xdr", {
      network: expected,
      networkPassphrase: passphrase,
      accountToSign: ACCOUNT,
    });
  });

  it("passes only the passphrase for a custom network", async () => {
    useNetwork(CUSTOM_PASSPHRASE);
    await new TestClient(CONTRACT).testWriteContract("m", [], ACCOUNT);

    const opts = vi.mocked(freighter.signTransaction).mock.calls[0][1] as any;
    expect(opts).toEqual({
      networkPassphrase: CUSTOM_PASSPHRASE,
      accountToSign: ACCOUNT,
    });
    expect(opts).not.toHaveProperty("network");
  });
});
