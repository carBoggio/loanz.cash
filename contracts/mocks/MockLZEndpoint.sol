// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { MessagingParams, MessagingReceipt, MessagingFee, Origin } from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";

/// @title  MockLZEndpoint
/// @notice Minimal LayerZero V2 endpoint mock for testing OApp contracts.
///
///         Implements only the three functions OApp.sol actually calls:
///           • setDelegate()   — called in OApp constructor via OAppCore
///           • send()          — called in OAppSender._lzSend()
///           • quote()         — called in OAppSender._quote()
///
///         Also exposes deliver() to push messages into an OApp from tests.
///
/// @dev    Does NOT inherit ILayerZeroEndpointV2 (which pulls in many sub-interfaces).
///         At the ABI level Solidity just checks function signatures, so the cast
///         `ILayerZeroEndpointV2(mockAddress)` in OAppCore works fine at runtime.
contract MockLZEndpoint {

    // Public eid so OAppCore can read it
    uint32  public eid;
    uint256 public defaultNativeFee = 0.001 ether;
    mapping(address => address) public delegates;

    uint64 private _nonce;

    // Captured outbound messages for test assertions
    struct SentMessage {
        uint32  dstEid;
        bytes32 receiver;
        bytes   message;
    }
    SentMessage[] public sentMessages;

    constructor(uint32 _eid) {
        eid = _eid;
    }

    receive() external payable {}

    // ─────────────────────────────────────────────────────────────────────────
    // Functions called by OApp internals
    // ─────────────────────────────────────────────────────────────────────────

    function setDelegate(address _delegate) external {
        delegates[msg.sender] = _delegate;
    }

    function send(
        MessagingParams calldata _params,
        address _refundAddress
    ) external payable returns (MessagingReceipt memory receipt) {
        uint256 fee = defaultNativeFee;
        if (msg.value > fee && _refundAddress != address(0)) {
            (bool ok, ) = _refundAddress.call{value: msg.value - fee}("");
            require(ok, "MockLZ: refund failed");
        }
        _nonce++;
        bytes32 guid = keccak256(abi.encode(_params, _nonce, block.timestamp));
        receipt = MessagingReceipt({ guid: guid, nonce: _nonce, fee: MessagingFee(fee, 0) });
        sentMessages.push(SentMessage({
            dstEid:   _params.dstEid,
            receiver: _params.receiver,
            message:  _params.message
        }));
    }

    function quote(
        MessagingParams calldata /* _params */,
        address /* _sender */
    ) external view returns (MessagingFee memory) {
        return MessagingFee(defaultNativeFee, 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Test helper — simulate the endpoint delivering a message to an OApp
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Calls lzReceive on `_oapp` as if this contract were the real endpoint.
    ///         The OAppReceiver validates `msg.sender == endpoint`, so this must be
    ///         the address stored as `endpoint` in the OApp.
    function deliver(
        address _oapp,
        Origin calldata _origin,
        bytes32 _guid,
        bytes calldata _message,
        address _executor,
        bytes calldata _extraData
    ) external payable {
        (bool ok, bytes memory err) = _oapp.call{value: msg.value}(
            abi.encodeWithSignature(
                "lzReceive((uint32,bytes32,uint64),bytes32,bytes,address,bytes)",
                _origin,
                _guid,
                _message,
                _executor,
                _extraData
            )
        );
        if (!ok) {
            if (err.length > 0) {
                assembly { revert(add(32, err), mload(err)) }
            }
            revert("MockLZ: deliver failed");
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Test helpers
    // ─────────────────────────────────────────────────────────────────────────

    function setDefaultNativeFee(uint256 fee) external {
        defaultNativeFee = fee;
    }

    function getSentMessagesCount() external view returns (uint256) {
        return sentMessages.length;
    }

    function getLastSentMessage() external view returns (SentMessage memory) {
        require(sentMessages.length > 0, "MockLZ: no messages sent");
        return sentMessages[sentMessages.length - 1];
    }

    function clearSentMessages() external {
        delete sentMessages;
    }
}
