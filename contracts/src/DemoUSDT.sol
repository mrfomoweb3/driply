// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title DemoUSDT - a faucetable 6-decimal stand-in for USDT on testnets
/// @notice Public testnets have no canonical USDT, so Driply's Sepolia demo
///         streams this instead. It mirrors USDT's decimals and, deliberately,
///         its non-standard `transfer`/`transferFrom` that return no data —
///         so the vault is exercised against the same quirk as mainnet USDT.
/// @dev Testnet only. `faucet()` mints freely and this is worthless by design.
contract DemoUSDT {
    string public constant name = "Driply Demo USDT";
    string public constant symbol = "dUSDT";
    uint8 public constant decimals = 6;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /// @notice Mint 1,000 dUSDT to the caller. No limit — this is a testnet toy.
    function faucet() external {
        _mint(msg.sender, 1_000e6);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        _usdtStyleReturn();
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, "allowance");
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        _usdtStyleReturn();
        return true;
    }

    function _mint(address to, uint256 value) private {
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function _transfer(address from, address to, uint256 value) private {
        require(to != address(0), "to=0");
        uint256 bal = balanceOf[from];
        require(bal >= value, "balance");
        unchecked {
            balanceOf[from] = bal - value;
        }
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }

    /// @dev Return zero bytes, exactly as mainnet USDT does.
    function _usdtStyleReturn() private pure {
        assembly {
            return(0, 0)
        }
    }
}
