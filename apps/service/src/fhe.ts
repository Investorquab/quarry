import type { JsonRpcProvider } from "ethers";
import type { Fhe, NetworkInfo } from "@quarry/client";

/** The relayer SDK on Sepolia, or the mock on a local Hardhat node. */
export async function createFhe(net: NetworkInfo, rpcUrl: string, provider: JsonRpcProvider): Promise<Fhe> {
  if (net.name === "localhost") {
    const { createMockFhe } = await import("@quarry/client/mock");
    return createMockFhe(provider);
  }
  const { createInstance, SepoliaConfig } = await import("@zama-fhe/relayer-sdk/node");
  return (await createInstance({ ...SepoliaConfig, network: rpcUrl })) as unknown as Fhe;
}
