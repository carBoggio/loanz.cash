// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title MockStargate
/// @notice Minimal Stargate Router mock for testing.
contract MockStargate {
    event SwapCalled(
        uint16 dstChainId,
        uint256 srcPoolId,
        uint256 dstPoolId,
        uint256 amountLD
    );

    struct lzTxObj {
        uint256 dstGasForCall;
        uint256 dstNativeAmount;
        bytes dstNativeAddr;
    }

    function swap(
        uint16 _dstChainId,
        uint256 _srcPoolId,
        uint256 _dstPoolId,
        address payable /*_refundAddress*/,
        uint256 _amountLD,
        uint256 /*_minAmountLD*/,
        lzTxObj memory /*_lzTxParams*/,
        bytes calldata /*_to*/,
        bytes calldata /*_payload*/
    ) external payable {
        emit SwapCalled(_dstChainId, _srcPoolId, _dstPoolId, _amountLD);
    }

    function quoteLayerZeroFee(
        uint16 /*_dstChainId*/,
        uint8 /*_functionType*/,
        bytes calldata /*_toAddress*/,
        bytes calldata /*_transferAndCallPayload*/,
        lzTxObj memory /*_lzTxParams*/
    ) external pure returns (uint256, uint256) {
        return (0.001 ether, 0);
    }
}
