// SPDX-License-Identifier: MIT

pragma solidity 0.8.28;

interface IPriceOracle {
    error ZeroAddress();
    error InvalidPrice();
    error PriceFeedNotFound();

    event PriceFeedSet(address indexed token, address indexed priceFeed);

    function getPrice(address token) external view returns (uint256);
    function setPriceFeed(address _tokenAddress, address _priceFeedAddress) external;
}
