// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title MockUSDCPool
/// @notice Minimal mock for USDCPool — used in DispatchContract tests.
contract MockUSDCPool {
    using SafeERC20 for IERC20;

    IERC20 public usdc;

    mapping(address => uint256) public deposits;
    uint256 public totalAvailable;
    uint256 public totalLent;

    constructor(address _usdc) {
        usdc = IERC20(_usdc);
    }

    function deposit(address user, uint256 amount) external {
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        deposits[user] += amount;
        totalAvailable += amount;
    }

    function lockForLoan(address /*user*/, uint256 amount) external {
        totalAvailable -= amount;
        totalLent += amount;
    }

    function releaseToUser(address user, uint256 amount) external {
        totalLent -= amount;
        usdc.safeTransfer(user, amount);
    }

    function returnFromRepay(uint256 amount) external {
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        if (totalLent >= amount) {
            totalLent -= amount;
        } else {
            totalLent = 0;
        }
        totalAvailable += amount;
    }

    function getAvailableLiquidity() external view returns (uint256) {
        return totalAvailable;
    }

    function getUserDeposit(address user) external view returns (uint256) {
        return deposits[user];
    }

    function getTotalYieldEarned() external pure returns (uint256) {
        return 0;
    }
}
