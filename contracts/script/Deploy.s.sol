// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {DripVault} from "../src/DripVault.sol";
import {DemoUSDT} from "../src/DemoUSDT.sol";

/// @notice Deploys DripVault. On a testnet it also deploys DemoUSDT so the
///         app has a faucetable 6-decimal token to stream (public testnets
///         have no canonical USDT). On mainnets only the vault is deployed —
///         point the app at the real USDT/USDC address instead.
contract Deploy is Script {
    function run() external {
        vm.startBroadcast();

        DripVault vault = new DripVault();
        console.log("DripVault:", address(vault));

        if (block.chainid == 11155111 || block.chainid == 31337) {
            DemoUSDT token = new DemoUSDT();
            console.log("DemoUSDT: ", address(token));
        }

        console.log("chainId:  ", block.chainid);
        vm.stopBroadcast();
    }
}
