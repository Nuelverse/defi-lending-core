// SPDX-License-Identifier: MIT

pragma solidity 0.8.28;

import {ICollateralManager} from "../interfaces/ICollateralManager.sol";

interface ILendingPool {
    // errors
    error ZeroMint();
    error ZeroAmount();
    error RUSDCAlreadySet(address);
    error InsufficientBalance();
    error InsufficientLiquidity();
    error InvalidReserveFactor();
    error AssetNotEnabled();
    error NoDebtToRepay();
    error BorrowTooSmall();
    error ZeroSharesToBurn();
    error DebtBelowMinimum(uint256, uint256);
    error InsufficientCollateralCapacity(uint256, uint256);

    //events
    event SupplyUSDC(address indexed user, uint256 amount, uint256 sharesMinted, uint256 supplyIndex);
    event WithdrawUSDC(address indexed user, uint256 amount, uint256 sharesBurned, uint256 supplyIndex);
    event BorrowUSDC(address indexed user, uint256 amount, uint256 sharesAdded, uint256 borrowIndex);
    event RepayUSDC(address indexed user, uint256 amount, uint256 sharesBurned, uint256 borrowIndex);

    event SupplyCollateral(address indexed user, address indexed collateralAsset, uint256 amount);
    event WithdrawCollateral(address indexed user, address indexed collateralAsset, uint256 amount);

    function supply(uint256 amount) external;

    function withdraw(uint256 amount) external;

    function depositCollateral(address asset, uint256 amount) external;

    function borrow(uint256 amount) external;

    function repay(uint256 amount) external;

    function withdrawCollateral(address asset, uint256 amount) external;

    function getCollateralBalanceOf(address user, address asset) external view returns (uint256);

    function getBorrowBalanceOf(address user) external view returns (uint256);

    function getAccountLiquidity(address user)
        external
        view
        returns (uint256 borrowCapacity, uint256 liquidationAdjustedValue, uint256 debtValue, uint256 availableToBorrow);

    function getHealthFactor(address user) external view returns (uint256);

    function getUtilization() external view returns (uint256);

    function getBorrowRate() external view returns (uint256);

    function getTotalSupplyBalance() external view returns (uint256);

    function getTotalBorrowBalance() external view returns (uint256);

    function getCollateralConfig(address asset) external view returns (ICollateralManager.CollateralConfig memory);
}
