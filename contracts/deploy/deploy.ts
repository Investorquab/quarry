import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";
import { configFor } from "../scripts/config";

/** Deploys Quarry on the Heath map. HOUSE_ADDRESS is the account the house hounds sign with (defaults to the deployer). */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const house = process.env.HOUSE_ADDRESS ?? deployer;
  const deployed = await hre.deployments.deploy("Quarry", {
    from: deployer,
    args: [configFor(), house],
    log: true,
  });
  console.log(`Quarry: ${deployed.address} (house ${house})`);
};
export default func;
func.id = "deploy_quarry";
func.tags = ["Quarry"];
