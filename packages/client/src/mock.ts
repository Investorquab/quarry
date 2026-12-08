import type { JsonRpcProvider } from "ethers";
import type { Fhe } from "./fhe.js";

/**
 * An FHEVM instance for a local Hardhat node running the Zama mock (`npx hardhat node`).
 * The node reports its FHEVM contract addresses through `fhevm_relayer_metadata`.
 * Kept in its own entry point so production bundles do not include the mock.
 */
export async function createMockFhe(provider: JsonRpcProvider): Promise<Fhe> {
  const { MockFhevmInstance, contracts } = await import("@fhevm/mock-utils");
  const meta = await provider.send("fhevm_relayer_metadata", []);
  const repo = await contracts.FhevmContractsRepository.create(provider, {
    aclContractAddress: meta.ACLAddress,
    kmsContractAddress: meta.KMSVerifierAddress,
  });
  const instance = await MockFhevmInstance.create(
    provider,
    provider,
    {
      aclContractAddress: meta.ACLAddress,
      chainId: meta.chainId,
      gatewayChainId: meta.gatewayChainId,
      inputVerifierContractAddress: meta.InputVerifierAddress,
      kmsContractAddress: meta.KMSVerifierAddress,
      verifyingContractAddressDecryption: repo.kmsVerifier.gatewayDecryptionAddress,
      verifyingContractAddressInputVerification: repo.inputVerifier.gatewayInputVerificationAddress,
    },
    {
      inputVerifierProperties: repo.inputVerifier.inputVerifierProperties,
      kmsVerifierProperties: repo.kmsVerifier.kmsVerifierProperties,
    },
  );
  return instance as unknown as Fhe;
}
