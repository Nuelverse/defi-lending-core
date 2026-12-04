// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {HealthLogic} from "../libraries/HealthLogic.sol";

contract HealthLogicHarness {
    function getCollateralValue(uint256 amount, uint8 decimals, uint256 price) external pure returns (uint256) {
        return HealthLogic.getCollateralValue(amount, decimals, price);
    }

    function getDebtValue(uint256 amount, uint8 decimals, uint256 price) external pure returns (uint256) {
        return HealthLogic.getDebtValue(amount, decimals, price);
    }

    function getBorrowCapacity(uint256 collateralValue, uint256 ltv) external pure returns (uint256) {
        return HealthLogic.getBorrowCapacity(collateralValue, ltv);
    }

    function getHealthFactor(uint256 collateralValue, uint256 liquidationThreshold, uint256 debtValue)
        external
        pure
        returns (uint256)
    {
        return HealthLogic.getHealthFactor(collateralValue, liquidationThreshold, debtValue);
    }
}
