import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

const NETWORK_CONFIG: Record<string, {
  lzEndpoint: string; lzBscChainId: number; tropykus: string;
  chainlinkFeed: string; stargateRouter: string;
}> = {
  rootstock: {
    lzEndpoint:     "0x1a44076050125825900e736c501f859c50fE728c",
    lzBscChainId:   102,
    tropykus:       process.env.TROPYKUS_ADDRESS ?? "",
    chainlinkFeed:  process.env.CHAINLINK_RBTCUSD_ADDRESS ?? "",
    stargateRouter: process.env.STARGATE_ROUTER_RSK ?? "",
  },
  rootstockTestnet: {
    lzEndpoint:     "0x1a44076050125825900e736c501f859c50fE728c",
    lzBscChainId:   10102,
    tropykus:       process.env.TROPYKUS_ADDRESS ?? "",
    chainlinkFeed:  process.env.CHAINLINK_RBTCUSD_ADDRESS ?? "",
    stargateRouter: process.env.STARGATE_ROUTER_RSK ?? "",
  },
};

async function main() {
  const networkName = network.name;
  console.log(`\nDeploying CollateralManager (v2) on: ${networkName}`);

  const [deployer] = await ethers.getSigners();
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Balance:  ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} RBTC`);

  const netCfg = NETWORK_CONFIG[networkName];
  if (!netCfg) throw new Error(`No config for network: ${networkName}`);

  const lzEndpoint      = netCfg.lzEndpoint;
  const lzBscChainId    = netCfg.lzBscChainId;
  const tropykusAddr    = netCfg.tropykus      || requireEnv("TROPYKUS_ADDRESS");
  const chainlinkFeed   = netCfg.chainlinkFeed || requireEnv("CHAINLINK_RBTCUSD_ADDRESS");
  const keeperAddress   = requireEnv("KEEPER_ADDRESS");
  const dispatchBSC     = requireEnv("DISPATCH_CONTRACT_BSC");
  const openOceanRouter = process.env.OPEN_OCEAN_ROUTER ?? ethers.ZeroAddress;
  const usdcToken       = process.env.USDC_ADDRESS_RSK  ?? ethers.ZeroAddress;
  const stargateRouter  = netCfg.stargateRouter || process.env.STARGATE_ROUTER_RSK || ethers.ZeroAddress;
  const delegate        = deployer.address;
  const initialReserve  = process.env.INITIAL_RESERVE_RBTC
    ? ethers.parseEther(process.env.INITIAL_RESERVE_RBTC)
    : 0n;

  console.log("\nConstructor args:");
  console.log(`  LZ Endpoint:      ${lzEndpoint}`);
  console.log(`  Tropykus:         ${tropykusAddr}`);
  console.log(`  Chainlink feed:   ${chainlinkFeed}`);
  console.log(`  Keeper:           ${keeperAddress}`);
  console.log(`  BSC chain ID:     ${lzBscChainId}`);
  console.log(`  Stargate router:  ${stargateRouter}`);
  console.log(`  Initial reserve:  ${ethers.formatEther(initialReserve)} RBTC`);

  console.log("\nDeploying...");
  const CMFactory = await ethers.getContractFactory("CollateralManager");
  const cm = await CMFactory.deploy(
    lzEndpoint, delegate, tropykusAddr, chainlinkFeed,
    keeperAddress, lzBscChainId, usdcToken, openOceanRouter, stargateRouter,
  );
  await cm.waitForDeployment();
  const cmAddress = await cm.getAddress();
  console.log(`CollateralManager deployed: ${cmAddress}`);

  console.log("Registering BSC peer...");
  const setPeerTx = await cm.setPeer(lzBscChainId, ethers.zeroPadValue(dispatchBSC, 32));
  await setPeerTx.wait();
  console.log(`Peer set: chain ${lzBscChainId} -> ${dispatchBSC}`);

  if (initialReserve > 0n) {
    console.log(`Initializing reserve with ${ethers.formatEther(initialReserve)} RBTC...`);
    const initTx = await cm.initializeReserve({ value: initialReserve });
    await initTx.wait();
    console.log(`reservaLibre:        ${ethers.formatEther(await cm.reservaLibre())} RBTC`);
    console.log(`reservaComprometida: ${ethers.formatEther(await cm.reservaComprometida())} RBTC`);
  } else {
    console.log("No initial reserve — call initializeReserve() later.");
  }

  const deploymentsDir  = path.join(__dirname, "../../deployments");
  const deploymentsFile = path.join(deploymentsDir, "rootstock.json");
  if (!fs.existsSync(deploymentsDir)) fs.mkdirSync(deploymentsDir, { recursive: true });
  const existing = fs.existsSync(deploymentsFile)
    ? JSON.parse(fs.readFileSync(deploymentsFile, "utf8")) : {};
  const updated = {
    ...existing,
    [networkName]: {
      collateralManager: cmAddress, tropykus: tropykusAddr, chainlinkFeed,
      lzEndpoint, dispatchContractBSC: dispatchBSC, openOceanRouter,
      stargateRouter, usdcToken, keeper: keeperAddress,
      lzBscChainId, deployedAt: new Date().toISOString(), deployer: deployer.address,
    },
  };
  fs.writeFileSync(deploymentsFile, JSON.stringify(updated, null, 2));
  console.log(`Addresses saved to: ${deploymentsFile}`);
  console.log(`\nDone! CollateralManager: ${cmAddress}`);
}

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val || val === "0x0000000000000000000000000000000000000000") {
    throw new Error(`Missing required env variable: ${key}`);
  }
  return val;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
