// SPDX-License-Identifier: MIT

pragma solidity 0.8.28;

interface ICollateralManager {
    struct CollateralConfig {
        bool isCollateralEnabled;
        uint256 ltv;
        uint256 liquidationThreshold;
        uint8 tokenDecimals;
    }
}
