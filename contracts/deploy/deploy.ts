import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";
import { configFor } from "../scripts/config";

/** Deploys Quarry on the Heath map. HOUSE_ADDRESS is the account the house hounds sign with (defaults to the deployer). */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const house = process.env.HOUSE_ADDRESS ?? deployer;
  // On live networks, price gas from the current base fee instead of the plugin's 1 gwei default:
  // Sepolia charges heavily per byte of deployed code (about 26M gas here) but gas itself is cheap.
  const fees: { maxFeePerGas?: string; maxPriorityFeePerGas?: string } = {};
  if (hre.network.live) {
    const block = await hre.ethers.provider.getBlock("latest");
    const tip = 1_000_000n; // 0.001 gwei
    fees.maxPriorityFeePerGas = tip.toString();
    fees.maxFeePerGas = ((block?.baseFeePerGas ?? 0n) * 3n + tip).toString();
  }
  const deployed = await hre.deployments.deploy("Quarry", {
    from: deployer,
    args: [configFor(), house],
    log: true,
    ...fees,
  });
  console.log(`Quarry: ${deployed.address} (house ${house})`);
};
export default func;
func.id = "deploy_quarry";
func.tags = ["Quarry"];
