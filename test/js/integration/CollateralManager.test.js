const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("LendingPool", function () {
  let lendingPool;
  let interestRateModel;
  let priceOracle;
  let fixedPointMath;
  let owner;
  let user1;
  let user2;
  let rusdc;
  let usdc;
  let weth;
  let wbtc;
  let mockWethFeed;
  let mockUsdcFeed;
  let mockBtcFeed;

  // Constants
  const INITIAL_USDC_BALANCE = ethers.parseUnits("100000", 6); // 100k USDC (6 decimals)
  const INITIAL_WETH_BALANCE = ethers.parseUnits("2000", 18); // 2k WETH (18 decimals)
  const INITIAL_WBTC_BALANCE = ethers.parseUnits("1000", 8); // 1k WBTC (8 decimals)
  const WAD = ethers.parseEther("1"); // 1e18

  // Interest rate model parameters
  const baseRate = 0;
  const kink = ethers.parseEther("0.8"); // 80%
  const kinkRate = ethers.parseEther("0.04"); // 4%
  const maxRate = ethers.parseEther("0.79"); // 79%
  const reserveFactor = ethers.parseEther("0.1"); // 10%

  beforeEach(async function () {
    // Get signers
    [owner, user1, user2] = await ethers.getSigners();

    // Deploy FixedPointMath library
    const FixedPointMath = await ethers.getContractFactory("FixedPointMath");
    fixedPointMath = await FixedPointMath.deploy();
    await fixedPointMath.waitForDeployment();
    const fixedPointAddress = await fixedPointMath.getAddress();

    // Deploy mock USDC
    const MockERC20 = await ethers.getContractFactory("MockERC20");
    usdc = await MockERC20.deploy("USD Coin", "USDC", 6);
    await usdc.waitForDeployment();

    // Deploy mock WETH
    weth = await MockERC20.deploy("Wrapped Ether", "WETH", 18);
    await weth.waitForDeployment();

    // Deploy mock btc
    wbtc = await MockERC20.deploy("Wrapped Bitcoin", "WBTC", 8);
    await wbtc.waitForDeployment();

    // Deploy mock price feeds (WETH, WBTC & USDC)
    const MockAggregator = await ethers.getContractFactory("MockAggregator");

    mockWethFeed = await MockAggregator.deploy(8, 200000000000n);
    await mockWethFeed.waitForDeployment();

    mockBtcFeed = await MockAggregator.deploy(8, 6000000000000n);
    await mockBtcFeed.waitForDeployment();

    mockUsdcFeed = await MockAggregator.deploy(8, 100000000n);
    await mockUsdcFeed.waitForDeployment();

    // Deploy Price Oracle
    const PriceOracle = await ethers.getContractFactory("PriceOracle");
    priceOracle = await PriceOracle.deploy();
    await priceOracle.waitForDeployment();

    // register mock(WETH, WBTC & USDC) price feeds
    await priceOracle.setPriceFeed(await weth.getAddress(), mockWethFeed);
    await priceOracle.setPriceFeed(await wbtc.getAddress(), mockBtcFeed);
    await priceOracle.setPriceFeed(await usdc.getAddress(), mockUsdcFeed);

    // Mint USDC, WBTC and WETH to test users
    await usdc.mint(user1.address, INITIAL_USDC_BALANCE);
    await usdc.mint(user2.address, INITIAL_USDC_BALANCE);

    await weth.mint(user1.address, INITIAL_WETH_BALANCE);
    await weth.mint(user2.address, INITIAL_WETH_BALANCE);

    await wbtc.mint(user1.address, INITIAL_WBTC_BALANCE);
    await wbtc.mint(user2.address, INITIAL_WBTC_BALANCE);

    // Deploy RUSDC (no constructor args now)
    const RUSDC = await ethers.getContractFactory("RUSDC");
    rusdc = await RUSDC.deploy();
    const rusdcAddress = await rusdc.getAddress();

    // Deploy InterestRateModel
    const InterestRateModel = await ethers.getContractFactory(
      "InterestRateModel",
      {
        libraries: {
          FixedPointMath: fixedPointAddress,
        },
      },
    );
    interestRateModel = await InterestRateModel.deploy(
      baseRate,
      kink,
      kinkRate,
      maxRate,
    );
    await interestRateModel.waitForDeployment();

    // Deploy LendingPool (without RUSDC address)
    const LendingPool = await ethers.getContractFactory("LendingPool", {
      libraries: {
        FixedPointMath: fixedPointAddress,
      },
    });
    lendingPool = await LendingPool.deploy(
      usdc,
      interestRateModel,
      priceOracle,
      reserveFactor,
      10, // min borrow 10 usdc
    );
    await lendingPool.waitForDeployment();

    // Wire them together using setters
    await rusdc.setPool(lendingPool);
    await lendingPool.setRUSDC(rusdcAddress);

    await weth.connect(user1).approve(lendingPool, INITIAL_WETH_BALANCE);
    await weth.connect(user2).approve(lendingPool, INITIAL_WETH_BALANCE);

    await wbtc.connect(user1).approve(lendingPool, INITIAL_WBTC_BALANCE);
    await wbtc.connect(user2).approve(lendingPool, INITIAL_WBTC_BALANCE);
  });

  describe("Collateral Configuration", function () {
    it("Should configure WETH as collateral", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        true,
      );
      const config = await lendingPool.getCollateralConfig(
        await weth.getAddress(),
      );
      expect(config.isCollateralEnabled).to.equal(true);
      expect(config.ltv).to.equal(ethers.parseEther("0.8"));
      expect(config.liquidationThreshold).to.equal(ethers.parseEther("0.85"));
      expect(config.tokenDecimals).to.equal(18);
    });

    it("should revert when configuring zero address as collateral", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await expect(
        lendingPool.setCollateralConfig(ethers.ZeroAddress, ltv, lt, true),
      ).to.be.revertedWithCustomError(lendingPool, "ZeroAddress");
    });

    it("should revert when configuring an address without contract code", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await expect(
        lendingPool.setCollateralConfig(user1, ltv, lt, true),
      ).to.be.revertedWithCustomError(lendingPool, "InvalidAssetContract");
    });

    it("should revert when LTV exceeds liquidation threshold", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.5");

      await expect(
        lendingPool.setCollateralConfig(await weth.getAddress(), ltv, lt, true),
      ).to.be.revertedWithCustomError(lendingPool, "InvalidLTV");
    });

    it("should revert when liquidation threshold exceeds 100%", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("2");

      await expect(
        lendingPool.setCollateralConfig(await weth.getAddress(), ltv, lt, true),
      ).to.be.revertedWithCustomError(
        lendingPool,
        "InvalidLiquidationThreshold",
      );
    });

    it("should allow owner to update existing collateral configuration", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        true,
      );

      //update existing configuration
      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ethers.parseEther("0.5"),
        ethers.parseEther("0.65"),
        false,
      );
      const config = await lendingPool.getCollateralConfig(
        await weth.getAddress(),
      );

      expect(config.isCollateralEnabled).to.equal(false);
      expect(config.ltv).to.equal(ethers.parseEther("0.5"));
      expect(config.liquidationThreshold).to.equal(ethers.parseEther("0.65"));
      expect(config.tokenDecimals).to.equal(18);
    });

    it("should not add the same collateral asset twice", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        true,
      );

      //reconfigure asset to verify it doesn't add twice
      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ethers.parseEther("0.5"),
        ethers.parseEther("0.65"),
        false,
      );
      expect(await lendingPool.getCollateralConfigLength()).to.equal(1);
    });

    it("should enforce the maximum collateral asset limit", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");
      const MockERC20 = await ethers.getContractFactory("MockERC20");

      for (let i = 0; i < 10; i++) {
        const mock = await MockERC20.deploy("Mock Coin", "MKC", 6);
        await mock.waitForDeployment();

        await lendingPool.setCollateralConfig(mock, ltv, lt, true);
      }

      await expect(
        lendingPool.setCollateralConfig(await weth.getAddress(), ltv, lt, true),
      )
        .to.be.revertedWithCustomError(lendingPool, "CollateralLimitReached")
        .withArgs(11n);
    });

    it("should revert when a non-owner configures collateral", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await expect(
        lendingPool
          .connect(user1)
          .setCollateralConfig(await weth.getAddress(), ltv, lt, true),
      ).to.be.revertedWithCustomError(
        lendingPool,
        "OwnableUnauthorizedAccount",
      );
    });
  });

  describe("Collateral Deposits", function () {
    beforeEach(async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        true,
      );
    });

    it("should deposit WETH as collateral", async function () {
      // user1 deposits collateral (WETH)
      await lendingPool
        .connect(user1)
        .depositCollateral(await weth.getAddress(), ethers.parseEther("1000"));

      // Verify pool balance and user recorded collateral balance
      expect(
        await lendingPool.getTotalCollateralPerAsset(await weth.getAddress()),
      ).to.equal(ethers.parseEther("1000"));

      expect(await weth.balanceOf(await lendingPool.getAddress())).to.equal(
        ethers.parseEther("1000"),
      );

      expect(
        await lendingPool.getCollateralBalanceOf(
          user1,
          await weth.getAddress(),
        ),
      ).to.equal(ethers.parseEther("1000"));
    });

    it("should revert when depositing zero collateral", async function () {
      await expect(
        lendingPool
          .connect(user1)
          .depositCollateral(await weth.getAddress(), 0),
      ).to.be.revertedWithCustomError(lendingPool, "ZeroAmount");
    });

    it("should revert when user has insufficient WETH balance", async function () {
      await weth.connect(user1).approve(lendingPool, INITIAL_WETH_BALANCE * 2n);

      await expect(
        lendingPool
          .connect(user1)
          .depositCollateral(
            await weth.getAddress(),
            INITIAL_WETH_BALANCE * 2n,
          ),
      ).to.be.revertedWithCustomError(weth, "ERC20InsufficientBalance");
    });

    it("should revert when depositing with insufficient allowance", async function () {
      // first mint more weth for user1; now has 4k eth with only 2k approved to the pool.
      await weth.mint(user1.address, INITIAL_WETH_BALANCE);

      await expect(
        lendingPool
          .connect(user1)
          .depositCollateral(
            await weth.getAddress(),
            INITIAL_WETH_BALANCE * 2n,
          ),
      ).to.be.revertedWithCustomError(weth, "ERC20InsufficientAllowance");
    });

    it("should revert when depositing an unconfigured asset", async function () {
      const usdcAddress = await usdc.getAddress();

      await expect(
        lendingPool
          .connect(user1)
          .depositCollateral(usdcAddress, ethers.parseUnits("100", 6)),
      ).to.be.revertedWithCustomError(lendingPool, "CollateralNotEnabled");
    });

    it("should revert when depositing disabled collateral", async function () {
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      // config asset but disabled false
      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        false,
      );

      await expect(
        lendingPool
          .connect(user1)
          .depositCollateral(
            await weth.getAddress(),
            ethers.parseEther("1000"),
          ),
      ).to.be.revertedWithCustomError(lendingPool, "CollateralNotEnabled");
    });

    it("should emit deposit event correctly", async function () {
      const collateralAmount = ethers.parseEther("1000");

      await expect(
        lendingPool
          .connect(user1)
          .depositCollateral(await weth.getAddress(), collateralAmount),
      )
        .to.emit(lendingPool, "SupplyCollateral")
        .withArgs(user1, await weth.getAddress(), collateralAmount);
    });

    it("should update total collateral correctly after multiple deposits", async function () {
      await lendingPool
        .connect(user1)
        .depositCollateral(await weth.getAddress(), ethers.parseEther("1000"));
      await lendingPool
        .connect(user2)
        .depositCollateral(await weth.getAddress(), ethers.parseEther("1000"));

      // Verify pool total collateral balance and user recorded collateral balance

      expect(
        await lendingPool.getTotalCollateralPerAsset(await weth.getAddress()),
      ).to.equal(ethers.parseEther("2000"));

      expect(
        await lendingPool.getCollateralBalanceOf(
          user1,
          await weth.getAddress(),
        ),
      ).to.equal(ethers.parseEther("1000"));
      expect(
        await lendingPool.getCollateralBalanceOf(
          user2,
          await weth.getAddress(),
        ),
      ).to.equal(ethers.parseEther("1000"));
    });
  });

  describe("Collateral Withdrawals", function () {
    beforeEach(async function () {
      // configure pool and user deposit collateral

      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        true,
      );

      // user1 deposits collateral (WETH)
      await lendingPool
        .connect(user1)
        .depositCollateral(await weth.getAddress(), ethers.parseEther("1000"));
    });

    it("should withdraw deposited collateral", async function () {
      const userWethBalBefore = await weth.balanceOf(user1);

      // initiate withdrawal
      await lendingPool
        .connect(user1)
        .withdrawCollateral(await weth.getAddress(), ethers.parseEther("1000"));

      expect(await weth.balanceOf(user1)).to.equal(
        ethers.parseEther("1000") + userWethBalBefore,
      );
      expect(
        await lendingPool.getCollateralBalanceOf(
          user1,
          await weth.getAddress(),
        ),
      ).to.equal(0);
    });

    it("should update total collateral after withdrawal", async function () {
      // initiate withdrawal
      await lendingPool
        .connect(user1)
        .withdrawCollateral(await weth.getAddress(), ethers.parseEther("1000"));

      expect(
        await lendingPool.getTotalCollateralPerAsset(await weth.getAddress()),
      ).to.equal(0);
    });

    it("should revert when withdrawing zero collateral", async function () {
      await expect(
        lendingPool
          .connect(user1)
          .withdrawCollateral(await weth.getAddress(), 0),
      ).to.be.revertedWithCustomError(lendingPool, "ZeroAmount");
    });

    it("should revert when withdrawing more collateral than deposited", async function () {
      await expect(
        lendingPool
          .connect(user1)
          .withdrawCollateral(
            await weth.getAddress(),
            ethers.parseEther("2000"),
          ),
      ).to.be.revertedWithCustomError(lendingPool, "InsufficientBalance");
    });

    it("should allow withdrawal of disabled collateral", async function () {
      // disable collteral

      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      // config asset but disabled false
      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        false,
      );
      const config = await lendingPool.getCollateralConfig(
        await weth.getAddress(),
      );

      expect(config.isCollateralEnabled).to.equal(false);

      await lendingPool
        .connect(user1)
        .withdrawCollateral(await weth.getAddress(), ethers.parseEther("1000"));

      expect(
        await lendingPool.getCollateralBalanceOf(
          user1,
          await weth.getAddress(),
        ),
      ).to.equal(0);
    });
  });

  describe("Collateral accounting and valuation tests", function () {
    beforeEach(async function () {
      // configure pool and user deposit collateral

      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        true,
      );
      // set config for btc
      await lendingPool.setCollateralConfig(
        await wbtc.getAddress(),
        ltv,
        lt,
        true,
      );

      // user1 deposits collateral (WETH)
      await lendingPool
        .connect(user1)
        .depositCollateral(await weth.getAddress(), ethers.parseEther("10"));
    });

    it("should calculate borrowing capacity from deposited collateral", async function () {
      const [capacity, , ,] = await lendingPool.getAccountLiquidity(user1);
      expect(capacity).to.equal(ethers.parseEther("16000"));
    });

    it("should calculate capacity correctly when collateral has different token decimals", async function () {
      // deposit btc collateral - used user2 here
      await lendingPool
        .connect(user2)
        .depositCollateral(
          await wbtc.getAddress(),
          ethers.parseUnits("0.5", 8),
        );
      const [capacity, , ,] = await lendingPool.getAccountLiquidity(user2);
      expect(capacity).to.equal(ethers.parseEther("24000"));
    });

    it("should update capacity when collateral configuration changes", async function () {
      // deposit btc collateral - used user2 here
      await lendingPool
        .connect(user2)
        .depositCollateral(
          await wbtc.getAddress(),
          ethers.parseUnits("0.5", 8),
        );
      // update btc collateral config
      await lendingPool.setCollateralConfig(
        await wbtc.getAddress(),
        ethers.parseEther("0.55"),
        ethers.parseEther("0.75"),
        true,
      );
      const [capacity, , ,] = await lendingPool.getAccountLiquidity(user2);
      expect(capacity).to.equal(ethers.parseEther("16500"));
    });

    it("should reflect changes in collateral prices", async function () {
      // change weth price to $1,700
      const MockAggregator = await ethers.getContractFactory("MockAggregator");
      const newMockWethFeed = await MockAggregator.deploy(8, 170000000000n);
      await newMockWethFeed.waitForDeployment();
      await priceOracle.setPriceFeed(await weth.getAddress(), newMockWethFeed);

      const [capacity, liquidationAdjustedValue, ,] =
        await lendingPool.getAccountLiquidity(user1);
      expect(capacity).to.equal(ethers.parseEther("13600"));
      expect(liquidationAdjustedValue).to.equal(ethers.parseEther("14450"));
    });

    it("should return zero capacity and zero liquidation adjusted value when user has no collateral", async function () {
      // user 2 doesn't have collateral deposited
      const [capacity, liquidationAdjustedValue, ,] =
        await lendingPool.getAccountLiquidity(user2);

      expect(capacity).to.equal(0);
      expect(liquidationAdjustedValue).to.equal(0);
    });

    it("should exclude disabled collateral from borrowing capacity", async function () {
      // disable collteral

      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      // config asset but disabled false
      await lendingPool.setCollateralConfig(
        await weth.getAddress(),
        ltv,
        lt,
        false,
      );

      const [capacity, , ,] = await lendingPool.getAccountLiquidity(user1);
      expect(capacity).to.equal(0);
    });

    it("should account for multiple collateral assets", async function () {
      // create and configure new asset
      const wbtcAddress = await wbtc.getAddress();
      const ltv = ethers.parseEther("0.8");
      const lt = ethers.parseEther("0.85");

      // config asset and user deposit new asset collateral
      await lendingPool.setCollateralConfig(wbtcAddress, ltv, lt, true);
      await lendingPool
        .connect(user1)
        .depositCollateral(wbtcAddress, ethers.parseUnits("1", 8));

      const [capacity, , ,] = await lendingPool.getAccountLiquidity(user1);
      expect(capacity).to.equal(ethers.parseEther("64000"));
    });

    it("should calculate liquidation adjusted value correctly", async function () {
      const [, liquidationAdjustedValue, , ,] =
        await lendingPool.getAccountLiquidity(user1);
      expect(liquidationAdjustedValue).to.equal(ethers.parseEther("17000"));
    });
  });
});
