import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

/**
 * Deploys ChaseWager, the escrow for secret Royal Seals stakes on friend chases, pointed at the Royal
 * Seals already deployed on this network (and through it, at its Quarry).
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const seals = await hre.deployments.get("RoyalSeals");
  const fees: { maxFeePerGas?: string; maxPriorityFeePerGas?: string } = {};
  if (hre.network.live) {
    const block = await hre.ethers.provider.getBlock("latest");
    const tip = 1_000_000n; // 0.001 gwei
    fees.maxPriorityFeePerGas = tip.toString();
    fees.maxFeePerGas = ((block?.baseFeePerGas ?? 0n) * 3n + tip).toString();
  }
  const deployed = await hre.deployments.deploy("ChaseWager", {
    from: deployer,
    args: [seals.address],
    log: true,
    ...fees,
  });
  console.log(`ChaseWager: ${deployed.address} (seals ${seals.address})`);
};
export default func;
func.id = "deploy_chase_wager";
func.tags = ["ChaseWager"];
