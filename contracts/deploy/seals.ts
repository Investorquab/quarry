import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

/**
 * Deploys Royal Seals, the ERC-7984 prize token, pointed at the Quarry already deployed on this network.
 * No dependency on the Quarry deploy step on purpose: running it can never redeploy the game.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const quarry = await hre.deployments.get("Quarry");
  const fees: { maxFeePerGas?: string; maxPriorityFeePerGas?: string } = {};
  if (hre.network.live) {
    const block = await hre.ethers.provider.getBlock("latest");
    const tip = 1_000_000n; // 0.001 gwei
    fees.maxPriorityFeePerGas = tip.toString();
    fees.maxFeePerGas = ((block?.baseFeePerGas ?? 0n) * 3n + tip).toString();
  }
  const deployed = await hre.deployments.deploy("RoyalSeals", {
    from: deployer,
    args: [quarry.address],
    log: true,
    ...fees,
  });
  console.log(`RoyalSeals: ${deployed.address} (quarry ${quarry.address})`);
};
export default func;
func.id = "deploy_royal_seals";
func.tags = ["RoyalSeals"];
