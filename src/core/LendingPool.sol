// SPDX-License-Identifier: MIT

pragma solidity 0.8.28;

import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {RUSDC} from "../tokens/RUSDC.sol";
import {InterestRateModel} from "../interest/InterestRateModel.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {FixedPointMath} from "../libraries/FixedPointMath.sol";
import {HealthLogic} from "../libraries/HealthLogic.sol";
import {CollateralManager} from "./CollateralManager.sol";
import {ILendingPool} from "../interfaces/ILendingPool.sol";
import {ICollateralManager} from "../interfaces/ICollateralManager.sol";

contract LendingPool is ILendingPool, CollateralManager, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using FixedPointMath for uint256;

    uint256 private constant WAD = 1e18;
    IERC20 public immutable usdc;
    RUSDC public rusdc;
    InterestRateModel public immutable interestRateModel;
    // PriceOracle public immutable priceOracle;
    uint256 public reserveFactor;
    uint256 public supplyIndex;
    uint256 public borrowIndex;
    uint256 public lastUpdateTimestamp;
    uint256 public immutable borrowMin;

    mapping(address => uint256) public userBorrowShares;
    uint256 internal totalBorrowShares;

    event InterestAccrued(
        uint256 supplyIndex,
        uint256 borrowIndex,
        uint256 utilization,
        uint256 supplyRate,
        uint256 borrowRate,
        uint256 timestamp
    );

    constructor(
        address _usdc,
        address _interestRateModel,
        address _priceOracle,
        uint256 _reserveFactor,
        uint256 _borrowMin
    ) Ownable(msg.sender) CollateralManager(_priceOracle) {
        if (_usdc == address(0) || _interestRateModel == address(0)) revert ZeroAddress();
        if (_borrowMin == 0) revert ZeroAmount();
        if (_reserveFactor >= WAD) revert InvalidReserveFactor();

        usdc = IERC20(_usdc);
        interestRateModel = InterestRateModel(_interestRateModel);
        reserveFactor = _reserveFactor;
        supplyIndex = WAD;
        borrowIndex = WAD;
        borrowMin = _borrowMin * 10 ** 6;
        lastUpdateTimestamp = block.timestamp;
    }

    function _accrueInterest() internal {
        uint256 timeElapsed = block.timestamp - lastUpdateTimestamp;
        if (timeElapsed == 0) {
            return;
        }
        // already handles totalSupply == 0 case in interestRateModel, which returns 0
        uint256 totalSupply = _totalSupplyBalance();
        uint256 totalBorrow = _totalBorrowBalance();
        uint256 utilization = interestRateModel.getUtilization(totalSupply, totalBorrow);
        uint256 borrowRate = interestRateModel.getBorrowRate(utilization);
        uint256 supplyRate = interestRateModel.getSupplyRate(borrowRate, utilization, reserveFactor);

        borrowIndex = interestRateModel.accrueInterest(borrowIndex, borrowRate, timeElapsed);
        supplyIndex = interestRateModel.accrueInterest(supplyIndex, supplyRate, timeElapsed);
        lastUpdateTimestamp = block.timestamp;

        emit InterestAccrued(supplyIndex, borrowIndex, utilization, supplyRate, borrowRate, block.timestamp);
    }

    function supply(uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0) {
            revert ZeroAmount();
        }
        _accrueInterest();
        uint256 sharesMinted = amount.wadDiv(supplyIndex);
        if (sharesMinted == 0) {
            revert ZeroMint();
        }
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        rusdc.mint(msg.sender, sharesMinted);

        emit SupplyUSDC(msg.sender, amount, sharesMinted, supplyIndex);
    }

    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) {
            revert ZeroAmount();
        }
        _accrueInterest();
        uint256 sharesBurned = amount.wadDivUp(supplyIndex);
        if (rusdc.balanceOf(msg.sender) < sharesBurned) {
            revert InsufficientBalance();
        }
        if (usdc.balanceOf(address(this)) < amount) {
            revert InsufficientLiquidity();
        }

        rusdc.burn(msg.sender, sharesBurned);
        usdc.safeTransfer(msg.sender, amount);

        emit WithdrawUSDC(msg.sender, amount, sharesBurned, supplyIndex);
    }

    function depositCollateral(address asset, uint256 amount) external {
        // check asset is enabled
        _requireCollateralEnabled(asset);
        if (amount == 0) revert ZeroAmount();
        _pullCollateral(IERC20(asset), msg.sender, amount);
        _increaseCollateral(msg.sender, asset, amount);

        emit SupplyCollateral(msg.sender, asset, amount);
    }

    function borrow(uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _accrueInterest();
        if (amount < borrowMin) revert BorrowTooSmall();

        uint256 sharesAdded = amount.wadDivUp(borrowIndex);
        userBorrowShares[msg.sender] += sharesAdded;
        totalBorrowShares += sharesAdded;

        _requireWithinCapacity(msg.sender);
        if (usdc.balanceOf(address(this)) < amount) {
            revert InsufficientLiquidity();
        }

        usdc.safeTransfer(msg.sender, amount);

        emit BorrowUSDC(msg.sender, amount, sharesAdded, borrowIndex);
    }

    function repay(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _accrueInterest();

        uint256 owed = _borrowBalanceOf(msg.sender);
        if (owed == 0) revert NoDebtToRepay();

        uint256 repayAmount = amount < owed ? amount : owed;
        uint256 sharesBurned;

        if (repayAmount == owed) {
            sharesBurned = userBorrowShares[msg.sender];
        } else {
            sharesBurned = repayAmount.wadDiv(borrowIndex);
            if (sharesBurned == 0) revert ZeroSharesToBurn();
        }

        userBorrowShares[msg.sender] -= sharesBurned;
        totalBorrowShares -= sharesBurned;

        uint256 remainingDebt = _borrowBalanceOf(msg.sender);

        if (remainingDebt > 0 && remainingDebt < borrowMin) {
            revert DebtBelowMinimum(remainingDebt, borrowMin);
        }

        emit RepayUSDC(msg.sender, repayAmount, sharesBurned, borrowIndex);
        usdc.safeTransferFrom(msg.sender, address(this), repayAmount);
    }

    function withdrawCollateral(address asset, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (amount > _collateralOf(msg.sender, asset)) revert InsufficientBalance();
        _accrueInterest();

        // this decreases user collateral and also total collateral per the asset
        _decreaseCollateral(msg.sender, asset, amount);

        // only check solvency if user has a debt
        if (userBorrowShares[msg.sender] > 0) {
            _requireWithinCapacity(msg.sender);
        }

        emit WithdrawCollateral(msg.sender, asset, amount);
        IERC20(asset).safeTransfer(msg.sender, amount);
    }

    //////////////////////////
    /// Internal Functions ///
    //////////////////////////

    function _borrowBalanceOf(address user) internal view returns (uint256) {
        return userBorrowShares[user].wadMulUp(borrowIndex);
    }

    function _totalBorrowBalance() internal view returns (uint256) {
        return totalBorrowShares.wadMulUp(borrowIndex);
    }

    function _totalSupplyBalance() internal view returns (uint256) {
        return rusdc.totalSupply().wadMul(supplyIndex);
    }

    function _requireWithinCapacity(address user) internal view {
        (uint256 borrowCapacity,) = _collateralPower(user);
        uint256 debtValue = HealthLogic.getDebtValue(
            _borrowBalanceOf(user), IERC20Metadata(address(usdc)).decimals(), priceOracle.getPrice(address(usdc))
        );

        if (debtValue > borrowCapacity) {
            revert InsufficientCollateralCapacity(debtValue, borrowCapacity);
        }
    }

    //////////////////////
    /// View Functions ///
    //////////////////////

    function getCollateralBalanceOf(address user, address asset) public view returns (uint256) {
        return _collateralOf(user, asset);
    }

    function getBorrowBalanceOf(address user) public view returns (uint256) {
        return _borrowBalanceOf(user);
    }

    function getAccountLiquidity(address user)
        public
        view
        returns (uint256 borrowCapacity, uint256 liquidationAdjustedValue, uint256 debtValue, uint256 availableToBorrow)
    {
        (borrowCapacity, liquidationAdjustedValue) = _collateralPower(user);
        debtValue = HealthLogic.getDebtValue(
            _borrowBalanceOf(user), IERC20Metadata(address(usdc)).decimals(), priceOracle.getPrice(address(usdc))
        );
        if (borrowCapacity < debtValue) {
            availableToBorrow = 0;
        } else {
            availableToBorrow = borrowCapacity - debtValue;
        }
    }

    function getHealthFactor(address user) public view returns (uint256) {
        (, uint256 liquidationAdjustedValue) = _collateralPower(user);

        uint256 debtValue = HealthLogic.getDebtValue(
            _borrowBalanceOf(user), IERC20Metadata(address(usdc)).decimals(), priceOracle.getPrice(address(usdc))
        );

        return HealthLogic.getHealthFactor(liquidationAdjustedValue, 1e18, debtValue);
    }

    function getUtilization() public view returns (uint256) {
        return interestRateModel.getUtilization(_totalSupplyBalance(), _totalBorrowBalance());
    }

    function getBorrowRate() public view returns (uint256) {
        return interestRateModel.getBorrowRate(getUtilization());
    }

    function getTotalBorrowBalance() external view returns (uint256) {
        return _totalBorrowBalance();
    }

    function getTotalSupplyBalance() external view returns (uint256) {
        return _totalSupplyBalance();
    }

    function getCollateralConfig(address asset) external view returns (ICollateralManager.CollateralConfig memory) {
        return _collateralConfig(asset);
    }

    function getCollateralConfigLength() external view returns (uint256) {
        return collateralAssets.length;
    }

    function getTotalCollateralPerAsset(address asset) external view returns (uint256) {
        return totalCollateralPerAsset[asset];
    }

    //// Setter Function ////////

    function setRUSDC(address _rusdc) external onlyOwner {
        if (address(rusdc) != address(0)) {
            revert RUSDCAlreadySet(address(rusdc));
        }
        if (_rusdc == address(0)) {
            revert ZeroAddress();
        }
        rusdc = RUSDC(_rusdc);
    }

    function setCollateralConfig(address asset, uint256 ltv, uint256 liquidationThreshold, bool enabled)
        external
        onlyOwner
    {
        _setCollateralConfig(asset, ltv, liquidationThreshold, enabled);
    }
}
